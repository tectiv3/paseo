import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sandboxConfigHash, SandboxConfigSchema } from "./sandbox-config.js";
import { readSandboxReport } from "./sandbox-status.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(config: string | null) {
  const root = mkdtempSync(join(tmpdir(), "sandbox-status-"));
  dirs.push(root);
  mkdirSync(join(root, "paseo"));
  if (config !== null) writeFileSync(join(root, "paseo", "sandbox.json"), config);
  return { root, env: { XDG_CONFIG_HOME: root } as NodeJS.ProcessEnv };
}

describe("readSandboxReport", () => {
  it("reports off with no file and nothing to restart", async () => {
    const { root, env } = setup(null);
    expect(await readSandboxReport(env, root)).toMatchObject({
      mode: "off",
      configError: null,
      restartRequired: false,
    });
  });

  it("asks for a restart when the file enables a sandbox the daemon does not run under", async () => {
    const { root, env } = setup('{"enabled": true, "write": ["~/code"]}');
    const report = await readSandboxReport(env, root);
    expect(report).toMatchObject({ mode: "off", restartRequired: true });
    expect(report.config?.write).toEqual(["~/code"]);
  });

  it("is current when the daemon runs under the profile the file describes", async () => {
    const { root, env } = setup('{"enabled": true, "write": ["~/code"]}');
    const hash = sandboxConfigHash(
      SandboxConfigSchema.parse({ enabled: true, write: ["~/code"] }),
      root,
    );
    const report = await readSandboxReport(
      { ...env, PASEO_SANDBOX: "seatbelt", PASEO_SANDBOX_HASH: hash },
      root,
    );
    expect(report).toMatchObject({ mode: "seatbelt", hash, restartRequired: false });
  });

  it("asks for a restart when the sandbox was turned off in the file", async () => {
    const { root, env } = setup('{"enabled": false}');
    const report = await readSandboxReport(
      { ...env, PASEO_SANDBOX: "seatbelt", PASEO_SANDBOX_HASH: "abc" },
      root,
    );
    expect(report.restartRequired).toBe(true);
  });

  it("reports an unreadable file instead of throwing", async () => {
    const { root, env } = setup("{ nope");
    const report = await readSandboxReport(env, root);
    expect(report.config).toBeNull();
    expect(report.configError).toContain("sandbox.json");
  });
});
