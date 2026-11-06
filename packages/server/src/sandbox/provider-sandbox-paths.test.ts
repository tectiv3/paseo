import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectProviderSandboxPaths } from "./provider-sandbox-paths.js";

const HOME = "/home/test";

function paths(env: NodeJS.ProcessEnv, providerId: string) {
  const found = collectProviderSandboxPaths({ env, platform: "darwin" }).find(
    (entry) => entry.providerId === providerId,
  );
  if (!found) throw new Error(`no declaration for ${providerId}`);
  return found;
}

describe("collectProviderSandboxPaths", () => {
  beforeEach(() => {
    vi.stubEnv("HOME", HOME);
    // The provider resolvers fall back to process.env; the result must not depend on it.
    vi.stubEnv("PI_CODING_AGENT_DIR", "/leak/pi");
    vi.stubEnv("CODEX_HOME", "/leak/codex");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses each provider's default state directory", () => {
    expect(paths({}, "claude").stateDirs).toEqual([`${HOME}/.claude`]);
    expect(paths({}, "claude").stateFileFamilies).toEqual([`${HOME}/.claude.json`]);
    expect(paths({}, "codex").stateDirs).toEqual([`${HOME}/.codex`]);
    expect(paths({}, "pi").stateDirs).toEqual([`${HOME}/.pi/agent`]);
    expect(paths({}, "copilot").stateDirs).toEqual([`${HOME}/.copilot`]);
    expect(paths({}, "opencode").stateDirs).toEqual([
      `${HOME}/.config/opencode`,
      `${HOME}/.local/share/opencode`,
      `${HOME}/.cache/opencode`,
      `${HOME}/.local/state/opencode`,
    ]);
  });

  it("follows the launcher's environment overrides", () => {
    expect(paths({ CODEX_HOME: "/x/codex" }, "codex").stateDirs).toEqual(["/x/codex"]);
    expect(paths({ PI_CODING_AGENT_DIR: "/x/pi" }, "pi").stateDirs).toEqual(["/x/pi"]);
    expect(paths({ PI_CODING_AGENT_DIR: "~/pi" }, "pi").stateDirs).toEqual([`${HOME}/pi`]);
    expect(paths({ PI_CODING_AGENT_SESSION_DIR: "/x/sessions" }, "pi").stateDirs).toContain(
      "/x/sessions",
    );
    expect(paths({ OPENCODE_CONFIG_DIR: "/x/oc" }, "opencode").stateDirs[0]).toBe("/x/oc");
    expect(paths({ XDG_DATA_HOME: "/x/data" }, "opencode").stateDirs).toContain("/x/data/opencode");
  });

  it("ignores the process environment for variables the launcher environment leaves unset", () => {
    expect(paths({}, "codex").stateDirs).toEqual([`${HOME}/.codex`]);
    expect(paths({}, "pi").stateDirs).toEqual([`${HOME}/.pi/agent`]);
  });

  it("drops empty and relative overrides instead of granting the working directory", () => {
    const env = {
      CLAUDE_CONFIG_DIR: "",
      CODEX_HOME: "   ",
      OPENCODE_CONFIG_DIR: "relative/oc",
      XDG_CONFIG_HOME: "",
      XDG_DATA_HOME: "data",
      PI_CODING_AGENT_DIR: "pi",
    };
    expect(paths(env, "claude").stateDirs).toEqual([`${HOME}/.claude`]);
    expect(paths(env, "claude").stateFileFamilies).toEqual([`${HOME}/.claude.json`]);
    expect(paths(env, "codex").stateDirs).toEqual([`${HOME}/.codex`]);
    expect(paths(env, "pi").stateDirs).toEqual([`${HOME}/.pi/agent`]);
    for (const entry of collectProviderSandboxPaths({ env, platform: "darwin" })) {
      for (const dir of [...entry.stateDirs, ...entry.stateFileFamilies]) {
        expect(dir.startsWith("/")).toBe(true);
      }
    }
  });

  it("keeps .claude.json inside CLAUDE_CONFIG_DIR instead of granting the home file", () => {
    const claude = paths({ CLAUDE_CONFIG_DIR: "/x/claude" }, "claude");
    expect(claude.stateDirs).toEqual(["/x/claude"]);
    expect(claude.stateFileFamilies).toEqual([]);
  });

  it("lists each directory once and grants OMP's XDG roots before they exist", () => {
    const omp = paths({ XDG_DATA_HOME: "/x/data" }, "omp").stateDirs;
    expect(new Set(omp).size).toBe(omp.length);
    expect(omp).toContain("/x/data/omp");
  });

  it("declares a command for every provider and none for the shared skills dir", () => {
    const all = collectProviderSandboxPaths({ env: {}, platform: "darwin" });
    for (const entry of all) {
      expect(entry.command === null).toBe(entry.providerId === "shared-skills");
    }
    expect(paths({}, "shared-skills").stateDirs).toEqual([`${HOME}/.agents`]);
  });
});
