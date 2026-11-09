import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepareSandboxLaunch, unpackedAsarPath } from "./launch.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(config: unknown | null) {
  // Under the real home: the profile re-allows writes in /private/var/folders, where a /tmp
  // fixture would sit inside a writable directory and fail the placement check.
  const root = realpathSync(mkdtempSync(join(homedir(), ".launch-test-")));
  dirs.push(root);
  mkdirSync(join(root, ".config/paseo"), { recursive: true });
  if (config !== null) {
    writeFileSync(
      join(root, ".config/paseo/sandbox.json"),
      typeof config === "string" ? config : JSON.stringify(config),
    );
  }
  return {
    home: root,
    paseoHome: join(root, ".paseo"),
    command: process.execPath,
    args: ["daemon.js"],
    env: { PATH: "/usr/bin:/bin", XDG_CONFIG_HOME: join(root, ".config") } as NodeJS.ProcessEnv,
  };
}

const canRunSandboxExec = process.platform === "darwin" && !process.env.PASEO_SANDBOX;

const psHelper = join(import.meta.dirname, "../../native/paseo-ps");
// The launcher symlinks this helper before it ever calls sandbox-exec, so the shim assertions run
// on any macOS checkout with the helper built.
const canInstallShim = process.platform === "darwin" && existsSync(psHelper);

// Stands in for sandbox-exec when only the launch environment is under test.
function acceptingSandboxExec(root: string): string {
  const stub = join(root, "accepting-sandbox-exec");
  writeFileSync(stub, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  return stub;
}

describe("prepareSandboxLaunch", () => {
  it("returns null when sandbox.json is missing or disabled", async () => {
    expect(await prepareSandboxLaunch(fixture(null))).toBeNull();
    expect(await prepareSandboxLaunch(fixture({ enabled: false }))).toBeNull();
  });

  it("refuses to start unsandboxed when the file cannot be parsed", async () => {
    await expect(prepareSandboxLaunch(fixture("{ nope"))).rejects.toMatchObject({
      code: "SANDBOX_CONFIG_INVALID",
    });
    await expect(
      prepareSandboxLaunch(fixture({ enabled: true, write: ["relative"] })),
    ).rejects.toMatchObject({
      code: "SANDBOX_CONFIG_INVALID",
    });
  });

  it("fails closed when the platform has no sandbox-exec", async () => {
    await expect(
      prepareSandboxLaunch({ ...fixture({ enabled: true }), platform: "linux" }),
    ).rejects.toMatchObject({ code: "SANDBOX_UNAVAILABLE" });
    await expect(
      prepareSandboxLaunch({
        ...fixture({ enabled: true }),
        sandboxExec: "/nonexistent/sandbox-exec",
      }),
    ).rejects.toMatchObject({ code: "SANDBOX_UNAVAILABLE" });
  });

  it.skipIf(!canRunSandboxExec)("rejects a config inside a writable root", async () => {
    const input = fixture({ enabled: true, write: ["~/.config"] });
    await expect(
      prepareSandboxLaunch({ ...input, env: { ...input.env, HOME: input.home } }),
    ).rejects.toMatchObject({ code: "SANDBOX_CONFIG_UNSAFE" });
  });

  it("reports a profile the preflight rejects, with its stderr", async () => {
    const input = fixture({ enabled: true });
    const stub = join(input.home, "fake-sandbox-exec");
    writeFileSync(
      stub,
      '#!/bin/sh\necho "profile is broken: Operation not permitted" >&2\nexit 71\n',
    );
    chmodSync(stub, 0o755);
    await expect(
      prepareSandboxLaunch({ ...input, platform: "darwin", sandboxExec: stub }),
    ).rejects.toMatchObject({
      code: "SANDBOX_PROFILE_INVALID",
      message: expect.stringContaining("cannot nest"),
    });
  });

  it.skipIf(!canRunSandboxExec)(
    "wraps the command in sandbox-exec -p and replaces inherited sandbox claims",
    async () => {
      const input = fixture({ enabled: true, write: ["~/work"] });
      const launch = await prepareSandboxLaunch({
        ...input,
        env: {
          ...input.env,
          PASEO_SANDBOX: "off",
          PASEO_SANDBOX_HASH: "forged",
          PASEO_SANDBOX_X: "1",
        },
      });
      expect(launch).not.toBeNull();
      expect(launch!.command).toBe("/usr/bin/sandbox-exec");
      expect(launch!.args.slice(0, 1)).toEqual(["-p"]);
      expect(launch!.args.slice(2)).toEqual([process.execPath, "daemon.js"]);
      expect(launch!.args[1]).toContain("(deny file-write*)");
      expect(launch!.env.PASEO_SANDBOX).toBe("seatbelt");
      expect(launch!.env.PASEO_SANDBOX_HASH).toBe(launch!.hash);
      expect(launch!.env.PASEO_SANDBOX_HASH).not.toBe("forged");
      expect(launch!.env.PASEO_SANDBOX_X).toBeUndefined();
      expect(launch!.env.PASEO_PS_HELPER).toMatch(/native\/paseo-ps$/);
    },
  );

  it.skipIf(!canInstallShim)(
    "shadows ps on PATH with the helper, and keeps the link fresh",
    async () => {
      const input = fixture({ enabled: true });
      const sandboxExec = acceptingSandboxExec(input.home);
      const launch = await prepareSandboxLaunch({ ...input, platform: "darwin", sandboxExec });
      const shimDirectory = join(input.paseoHome, "bin");
      const shim = join(shimDirectory, "ps");

      expect(launch).not.toBeNull();
      expect(launch!.env.PATH).toBe(`${shimDirectory}:/usr/bin:/bin`);
      expect(lstatSync(shim).isSymbolicLink()).toBe(true);
      expect(realpathSync(shim)).toBe(realpathSync(psHelper));
      expect(launch!.warnings.some((warning) => warning.includes("shim"))).toBe(false);

      // A relaunch whose PATH already carries the shim must not stack a second copy.
      const again = await prepareSandboxLaunch({
        ...input,
        platform: "darwin",
        sandboxExec,
        env: { ...input.env, PATH: launch!.env.PATH },
      });
      expect(again!.env.PATH).toBe(`${shimDirectory}:/usr/bin:/bin`);
      expect(realpathSync(shim)).toBe(realpathSync(psHelper));
    },
  );

  it.skipIf(!canInstallShim)("replaces a shim someone else left behind", async () => {
    const input = fixture({ enabled: true });
    const shim = join(input.paseoHome, "bin/ps");
    mkdirSync(join(input.paseoHome, "bin"), { recursive: true });
    writeFileSync(shim, "#!/bin/sh\necho forged\n", { mode: 0o755 });

    await prepareSandboxLaunch({
      ...input,
      platform: "darwin",
      sandboxExec: acceptingSandboxExec(input.home),
    });

    expect(lstatSync(shim).isSymbolicLink()).toBe(true);
    expect(realpathSync(shim)).toBe(realpathSync(psHelper));
  });

  it.skipIf(!canRunSandboxExec)("gives the same hash for different PATHs", async () => {
    const input = fixture({ enabled: true });
    const a = await prepareSandboxLaunch(input);
    const b = await prepareSandboxLaunch({ ...input, env: { ...input.env, PATH: "/bin" } });
    expect(a!.hash).toBe(b!.hash);
  });
});

describe("unpackedAsarPath", () => {
  it("points a path inside app.asar at the unpacked copy", () => {
    expect(
      unpackedAsarPath(
        "/Applications/Paseo.app/Contents/Resources/app.asar/node_modules/x/native/paseo-ps",
      ),
    ).toBe(
      "/Applications/Paseo.app/Contents/Resources/app.asar.unpacked/node_modules/x/native/paseo-ps",
    );
  });

  it("leaves a path outside an archive alone", () => {
    expect(unpackedAsarPath("/repo/packages/server/native/paseo-ps")).toBe(
      "/repo/packages/server/native/paseo-ps",
    );
  });
});
