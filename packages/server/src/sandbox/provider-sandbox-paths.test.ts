import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collectProviderSandboxPaths } from "./provider-sandbox-paths.js";

function paths(env: NodeJS.ProcessEnv, providerId: string) {
  const found = collectProviderSandboxPaths({ env, platform: "darwin" }).find(
    (entry) => entry.providerId === providerId,
  );
  if (!found) throw new Error(`no declaration for ${providerId}`);
  return found;
}

describe("collectProviderSandboxPaths", () => {
  const home = homedir();

  it("uses each provider's default state directory", () => {
    expect(paths({}, "claude").stateDirs).toEqual([join(home, ".claude")]);
    expect(paths({}, "claude").stateFileFamilies).toEqual([join(home, ".claude.json")]);
    expect(paths({}, "codex").stateDirs).toEqual([join(home, ".codex")]);
    expect(paths({}, "pi").stateDirs).toEqual([join(home, ".pi", "agent")]);
    expect(paths({}, "opencode").stateDirs).toEqual([
      join(home, ".config/opencode"),
      join(home, ".local/share/opencode"),
      join(home, ".cache/opencode"),
      join(home, ".local/state/opencode"),
    ]);
  });

  it("follows the launcher's environment overrides", () => {
    expect(paths({ CODEX_HOME: "/x/codex" }, "codex").stateDirs).toEqual(["/x/codex"]);
    expect(paths({ PI_CODING_AGENT_DIR: "/x/pi" }, "pi").stateDirs).toEqual(["/x/pi"]);
    expect(paths({ OPENCODE_CONFIG_DIR: "/x/oc" }, "opencode").stateDirs[0]).toBe("/x/oc");
    expect(paths({ XDG_DATA_HOME: "/x/data" }, "opencode").stateDirs).toContain("/x/data/opencode");
  });

  it("keeps .claude.json inside CLAUDE_CONFIG_DIR instead of granting the home file", () => {
    const claude = paths({ CLAUDE_CONFIG_DIR: "/x/claude" }, "claude");
    expect(claude.stateDirs).toEqual(["/x/claude"]);
    expect(claude.stateFileFamilies).toEqual([]);
  });

  it("declares a binary command for every provider and the shared skills dir", () => {
    const all = collectProviderSandboxPaths({ env: {}, platform: "darwin" });
    expect(
      all.filter((entry) => entry.providerId !== "shared-skills").every((entry) => entry.command),
    ).toBe(true);
    expect(paths({}, "shared-skills").stateDirs).toEqual([join(home, ".agents")]);
  });
});
