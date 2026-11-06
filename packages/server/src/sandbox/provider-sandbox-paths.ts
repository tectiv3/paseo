import { homedir } from "node:os";
import { join } from "node:path";
import { claudeConfigDir } from "../server/agent/providers/claude/project-dir.js";
import { resolveCodexHomeDir } from "../server/agent/providers/codex-app-server-agent.js";
import { resolveOmpDiagnosticPaths } from "../server/agent/providers/omp/provider-config.js";
import { openCodeConfigDirectory } from "../server/agent/providers/opencode/v2/bridge-provisioning.js";
import { resolvePiAgentDir } from "../server/agent/providers/pi/agent.js";

// What a built-in provider needs under $HOME, resolved the way the provider resolves it for a
// process launched with `env`. The sandbox grants these instead of keeping its own list, so a
// provider that moves its state directory changes both at once. Kept out of the protocol
// package's provider manifest: that one is shared with clients and carries no filesystem facts.
export interface ProviderSandboxPaths {
  providerId: string;
  /** Read and write; each is a directory. */
  stateDirs: string[];
  /** Read and write; single files. */
  stateFiles: string[];
  /** Read and write; a file plus the temp and lock siblings the provider writes beside it. */
  stateFileFamilies: string[];
  /** Default command, resolved on the launcher's PATH by the sandbox module. */
  command: string;
  /** Directories the command's realpath lives in, granted read-only when it resolves under $HOME. */
  binaryInstallDirs: string[];
}

export interface ProviderSandboxInput {
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

// Not declared: cursor, kimi, kiro and trae. Their state directories are not verified against an
// installed CLI, so under the sandbox they fail on first write until the user adds the
// directory to `write`.
export function collectProviderSandboxPaths(input: ProviderSandboxInput): ProviderSandboxPaths[] {
  const { env } = input;
  const home = homedir();
  const platform = input.platform ?? process.platform;
  const xdg = (variable: string, fallback: string) => env[variable] || join(home, fallback);
  const omp = resolveOmpDiagnosticPaths(env, home, platform);
  const piSessionDir = env.PI_CODING_AGENT_SESSION_DIR?.trim();

  return [
    {
      providerId: "claude",
      stateDirs: [claudeConfigDir(env)],
      stateFiles: [],
      // With CLAUDE_CONFIG_DIR set Claude keeps `.claude.json` inside it, already covered.
      stateFileFamilies: env.CLAUDE_CONFIG_DIR ? [] : [join(home, ".claude.json")],
      command: "claude",
      binaryInstallDirs: [join(home, ".local/share/claude")],
    },
    {
      providerId: "codex",
      stateDirs: [resolveCodexHomeDir(env)],
      stateFiles: [],
      stateFileFamilies: [],
      command: "codex",
      binaryInstallDirs: [],
    },
    {
      providerId: "opencode",
      stateDirs: [
        openCodeConfigDirectory(env),
        join(xdg("XDG_DATA_HOME", ".local/share"), "opencode"),
        join(xdg("XDG_CACHE_HOME", ".cache"), "opencode"),
        join(xdg("XDG_STATE_HOME", ".local/state"), "opencode"),
      ],
      stateFiles: [],
      stateFileFamilies: [],
      command: "opencode",
      binaryInstallDirs: [join(home, ".opencode")],
    },
    {
      providerId: "pi",
      stateDirs: [
        resolvePiAgentDir(env as Record<string, string>),
        ...(piSessionDir ? [piSessionDir] : []),
      ],
      stateFiles: [],
      stateFileFamilies: [],
      command: "pi",
      binaryInstallDirs: [join(home, "Library/pnpm")],
    },
    {
      providerId: "omp",
      stateDirs: [
        omp.configRoot,
        omp.agentDir,
        omp.xdgDataRoot,
        omp.xdgStateRoot,
        omp.xdgCacheRoot,
      ],
      stateFiles: [],
      stateFileFamilies: [],
      command: "omp",
      binaryInstallDirs: [join(home, ".bun")],
    },
    {
      providerId: "copilot",
      stateDirs: [join(home, ".copilot")],
      stateFiles: [],
      stateFileFamilies: [],
      command: "copilot",
      binaryInstallDirs: [],
    },
    {
      // Skills shared across agents; not a provider, but each reads it.
      providerId: "shared-skills",
      stateDirs: [join(home, ".agents")],
      stateFiles: [],
      stateFileFamilies: [],
      command: "",
      binaryInstallDirs: [],
    },
  ];
}
