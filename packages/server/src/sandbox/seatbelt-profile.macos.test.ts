import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SandboxConfigSchema } from "./sandbox-config.js";
import { createSandboxFilesystem } from "./sandbox-filesystem.js";
import { buildSeatbeltProfile } from "./seatbelt-profile.js";

const PS_HELPER = join(import.meta.dirname, "../../native/paseo-ps");

// Real /usr/bin/sandbox-exec against a throwaway $HOME. The fixture lives under the real home
// rather than /tmp because the profile re-allows writes under /private/var/folders.
const canRun =
  process.platform === "darwin" &&
  !process.env.PASEO_SANDBOX &&
  spawnSync("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/usr/bin/true"])
    .status === 0;

// `ps aux` and `ps -ef` end in a free-form command column; everything before it is one token each.
function commandColumnOf(output: string, pid: number): string | null {
  for (const line of output.split("\n")) {
    const match = line.match(
      /^\S+\s+(\d+)\s+[\d.]+\s+[\d.]+\s+\d+\s+\d+\s+\S+\s+\S+\s+\S+\s+\S+\s?(.*)$/,
    );
    if (match && Number(match[1]) === pid) return match[2];
  }
  return null;
}

describe.skipIf(!canRun)("seatbelt profile under sandbox-exec", () => {
  let home: string;
  let outside: string;
  let profile: string;
  let shimDirectory: string;

  const run = (script: string) =>
    spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "/bin/sh", "-c", script], {
      encoding: "utf8",
    });

  // What the launcher does for every sandboxed process: shadow /bin/ps (setuid, not executable
  // under sandbox-exec) with the helper, first on PATH.
  const runOnSandboxPath = (script: string) =>
    spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "/bin/sh", "-c", script], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${shimDirectory}:${process.env.PATH ?? ""}` },
    });

  // The harness is unsandboxed, so it can read the same process table /bin/ps reads.
  const referencePs = (args: string[]) =>
    spawnSync("/bin/ps", args, { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });

  const buildProfile = () =>
    buildSeatbeltProfile({
      config: SandboxConfigSchema.parse({
        enabled: true,
        write: [join(home, "code")],
        read: [join(home, "ro")],
        deny: [join(home, "code/project/secrets")],
      }),
      home,
      paseoHome: join(home, ".paseo"),
      configFile: join(home, ".config/paseo/sandbox.json"),
      providers: [],
      launcherReads: [PS_HELPER],
      providerBinaries: [
        {
          command: "tool",
          realPath: join(home, "toolchain/tool.sh"),
          installDirs: [join(home, "toolchain")],
        },
      ],
      fs: createSandboxFilesystem(),
    });

  beforeAll(async () => {
    home = realpathSync(mkdtempSync(join(homedir(), ".seatbelt-test-")));
    outside = realpathSync(mkdtempSync(join(homedir(), ".seatbelt-outside-")));
    for (const dir of [
      "code/project",
      "code/project/secrets",
      "ro",
      ".ssh",
      ".config/paseo",
      "toolchain",
      ".paseo",
    ]) {
      mkdirSync(join(home, dir), { recursive: true });
    }
    writeFileSync(join(home, "code/project/file.txt"), "work");
    writeFileSync(join(home, "code/project/secrets/key"), "secret");
    writeFileSync(join(home, "ro/readme"), "ro");
    writeFileSync(join(home, ".ssh/id_rsa"), "PRIVATE");
    writeFileSync(join(home, ".config/paseo/sandbox.json"), "{}");
    writeFileSync(join(home, "toolchain/tool.sh"), "#!/bin/sh\necho tool-ran\n", { mode: 0o755 });
    writeFileSync(join(outside, "target.txt"), "linked");
    symlinkSync(join(outside, "target.txt"), join(home, "code/link-to-outside"));
    symlinkSync(join(home, ".ssh/id_rsa"), join(home, "code/link-to-denied"));
    symlinkSync(join(home, "code/project/file.txt"), join(home, "ro/link-to-granted"));
    symlinkSync(join(outside, "target.txt"), join(home, "ro/link-to-outside"));
    shimDirectory = join(home, ".paseo/bin");
    mkdirSync(shimDirectory, { recursive: true });
    symlinkSync(PS_HELPER, join(shimDirectory, "ps"));
    profile = (await buildProfile()).profile;
  });

  afterAll(() => {
    rmSync(home, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it("denies reads under $HOME outside the allowlist and allows reads inside it", () => {
    expect(run(`cat ${home}/.ssh/id_rsa`).status).not.toBe(0);
    expect(run(`cat ${home}/code/project/file.txt`).stdout).toBe("work");
    expect(run(`cat ${home}/ro/readme`).stdout).toBe("ro");
  });

  it("keeps a read-only path unwritable and a write root writable", () => {
    expect(run(`echo x > ${home}/ro/new`).status).not.toBe(0);
    expect(run(`echo x > ${home}/code/project/new`).status).toBe(0);
    expect(run(`echo x > ${home}/elsewhere`).status).not.toBe(0);
  });

  it("lets a deny inside a write root win", () => {
    expect(run(`cat ${home}/code/project/secrets/key`).status).not.toBe(0);
    expect(run(`echo x > ${home}/code/project/secrets/new`).status).not.toBe(0);
  });

  it("reads sandbox.json but cannot write it or rename its parent", () => {
    expect(run(`cat ${home}/.config/paseo/sandbox.json`).stdout).toBe("{}");
    expect(run(`echo x > ${home}/.config/paseo/sandbox.json`).status).not.toBe(0);
    expect(run(`mv ${home}/.config/paseo ${home}/.config/paseo-moved`).status).not.toBe(0);
    expect(run(`mv ${home}/.config ${home}/.config-moved`).status).not.toBe(0);
  });

  it("runs a binary under a granted install dir", () => {
    expect(run(`${home}/toolchain/tool.sh`).stdout.trim()).toBe("tool-ran");
  });

  it("follows a symlink under $HOME that points outside it", () => {
    expect(run(`cat ${home}/code/link-to-outside`).stdout).toBe("linked");
  });

  it("warns about a granted dir's symlink to a denied home path, and only those", async () => {
    const { warnings } = await buildProfile();
    // link-to-granted and the read-only dir's link to a target outside $HOME are readable.
    expect([...warnings].sort()).toEqual(
      [
        `${home}/code contains a symlink to ${home}/.ssh/id_rsa, which stays denied; add the target to read or write.`,
        `${home}/code contains a symlink to ${outside}/target.txt, which stays denied; add the target to read or write.`,
      ].sort(),
    );
  });

  it("lists $HOME without reading its files", () => {
    const listing = run(`ls -A ${home}`);
    expect(listing.status).toBe(0);
    expect(listing.stdout).toContain(".ssh");
  });

  it("does not let a denied file be hard-linked into a write root", () => {
    expect(run(`ln ${home}/.ssh/id_rsa ${home}/code/project/stolen`).status).not.toBe(0);
  });

  it("resolves ps on PATH to the helper, not the setuid binary", () => {
    expect(runOnSandboxPath("command -v ps").stdout.trim()).toBe(join(shimDirectory, "ps"));
    // The reason the shim exists: exec of the setuid binary is refused even under (allow default).
    expect(run("/bin/ps aux").status).not.toBe(0);
  });

  it("answers ps aux like /bin/ps does outside the sandbox", () => {
    const reference = referencePs(["aux"]);
    const inner = runOnSandboxPath("ps aux");
    expect(reference.status).toBe(0);
    expect(inner.status).toBe(0);

    const headerTokens = (output: string) => (output.split("\n")[0] ?? "").trim().split(/\s+/);
    expect(headerTokens(inner.stdout)).toEqual(headerTokens(reference.stdout));

    const referenceCommand = commandColumnOf(reference.stdout, process.pid);
    expect(referenceCommand).toBeTruthy();
    expect(commandColumnOf(inner.stdout, process.pid)).toBe(referenceCommand);
  });

  it("answers ps -p <pid> with the same pid and command columns as /bin/ps", () => {
    const reference = referencePs(["-p", String(process.pid), "-o", "pid=", "-o", "command="]);
    const inner = runOnSandboxPath(`ps -p ${process.pid} -o pid= -o command=`);
    expect(reference.status).toBe(0);
    expect(inner.status).toBe(0);
    expect(inner.stdout).toBe(reference.stdout);
  });

  it("refuses arguments it does not implement, with the alternatives", () => {
    const inner = runOnSandboxPath("ps -g 1");
    expect(inner.status).toBe(2);
    expect(inner.stdout).toBe("");
    expect(inner.stderr).toContain("paseo-ps: unsupported arguments");
    expect(inner.stderr).toContain("pgrep -fl");
    expect(runOnSandboxPath("ps -p 999999").status).toBe(1);
  });

  it("answers the daemon's two ps queries from inside the sandbox with ps's identity strings", () => {
    const mine = run(`${PS_HELPER} -ww -p ${process.pid} -o lstart= -o command=`);
    const reference = spawnSync("/bin/ps", ["-ww", "-p", String(process.pid), "-o", "lstart="], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
    });
    expect(mine.status).toBe(0);
    expect(mine.stdout.slice(0, 24)).toBe(reference.stdout.trim().slice(0, 24));
    expect(mine.stdout).toContain("node");

    const table = run(`${PS_HELPER} -A -ww -o pid= -o ppid= -o lstart=`);
    expect(table.status).toBe(0);
    expect(table.stdout).toMatch(new RegExp(`^\\s*${process.pid}\\s+\\d+\\s+\\w{3} \\w{3} `, "m"));
    expect(run(`${PS_HELPER} -ww -p 999999 -o lstart= -o command=`).status).toBe(1);
  });
});
