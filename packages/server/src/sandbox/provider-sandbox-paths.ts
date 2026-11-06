import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { claudeConfigDir } from "../server/agent/providers/claude/project-dir.js";
import { resolveCodexHomeDir } from "../server/agent/providers/codex-app-server-agent.js";
import { resolveOmpDiagnosticPaths } from "../server/agent/providers/omp/provider-config.js";
import { openCodeConfigDirectory } from "../server/agent/providers/opencode/v2/bridge-provisioning.js";
import { resolvePiAgentDir } from "../server/agent/providers/pi/agent.js";

// What a built-in provider needs under $HOME. Where a provider resolves its own state directory
// (Claude, Codex, OpenCode config, Pi, OMP) the declaration calls that resolver, so the sandbox
// follows the provider when it moves. The rest (Copilot, OpenCode data/cache/state, Claude's
// `.claude.json` and install dir) are stated here and have to be kept in step by hand. Kept out
// of the protocol package's provider manifest, which clients share and which carries no
// filesystem facts.
export interface ProviderSandboxPaths {
  providerId: string;
  /** Read and write; each is a directory. */
  stateDirs: string[];
  /** Read and write; a file plus the temp and lock siblings the provider writes beside it. */
  stateFileFamilies: string[];
  /** Default command, resolved on the launcher's PATH by the sandbox module; null for none. */
  command: string | null;
  /**
   * Directories the command's realpath is known to live in, granted read-only when it resolves
   * under $HOME. Other layouts (npm prefixes, nvm, volta, mise) are not covered: the sandbox
   * module should derive the package root from the realpath, or the user adds them to `read`.
   */
  binaryInstallDirs: string[];
}

export interface ProviderSandboxInput {
  /** The launcher's environment; the provider resolvers read nothing else except `HOME`. */
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

const ABSOLUTE_PATH_VARIABLES = [
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  "OPENCODE_CONFIG_DIR",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "PI_CODING_AGENT_SESSION_DIR",
  "PI_CONFIG_DIR",
] as const;

// An empty or relative override would otherwise become a grant on the launcher's working
// directory once the profile builder resolves it. Pi alone documents a `~` form.
function sanitizeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean: NodeJS.ProcessEnv = { ...env };
  for (const name of ABSOLUTE_PATH_VARIABLES) {
    const value = clean[name]?.trim();
    if (!value || (name !== "PI_CONFIG_DIR" && !isAbsolute(value))) delete clean[name];
    else clean[name] = value;
  }
  const piAgentDir = clean.PI_CODING_AGENT_DIR?.trim();
  if (
    !piAgentDir ||
    !(isAbsolute(piAgentDir) || piAgentDir === "~" || piAgentDir.startsWith("~/"))
  ) {
    delete clean.PI_CODING_AGENT_DIR;
  }
  return clean;
}

function unique(paths: string[]): string[] {
  return [...new Set(paths.filter((entry) => entry.length > 0 && isAbsolute(entry)))];
}

// Not declared: cursor, kimi, kiro and trae. Their state directories are not verified against an
// installed CLI, so under the sandbox they fail on first write until the user adds the
// directory to `write`.
export function collectProviderSandboxPaths(input: ProviderSandboxInput): ProviderSandboxPaths[] {
  const env = sanitizeEnv(input.env);
  const home = homedir();
  const platform = input.platform ?? process.platform;
  const xdg = (variable: string, fallback: string) => env[variable] || join(home, fallback);
  const omp = resolveOmpDiagnosticPaths(env, home, platform);
  // OMP only uses an XDG root that exists when it starts; one created later is still its own.
  const ompXdg = (["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"] as const).flatMap((name) =>
    env[name] ? [join(env[name], "omp")] : [],
  );

  const declarations: ProviderSandboxPaths[] = [
    {
      providerId: "claude",
      stateDirs: [claudeConfigDir(env)],
      // With CLAUDE_CONFIG_DIR set Claude keeps `.claude.json` inside it, already covered.
      stateFileFamilies: env.CLAUDE_CONFIG_DIR ? [] : [join(home, ".claude.json")],
      command: "claude",
      binaryInstallDirs: [join(home, ".local/share/claude")],
    },
    {
      providerId: "codex",
      stateDirs: [resolveCodexHomeDir(env)],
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
      stateFileFamilies: [],
      command: "opencode",
      binaryInstallDirs: [join(home, ".opencode")],
    },
    {
      providerId: "pi",
      stateDirs: [
        resolvePiAgentDir(env, {}),
        ...(env.PI_CODING_AGENT_SESSION_DIR ? [env.PI_CODING_AGENT_SESSION_DIR] : []),
      ],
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
        ...ompXdg,
      ],
      stateFileFamilies: [],
      command: "omp",
      binaryInstallDirs: [join(home, ".bun")],
    },
    {
      providerId: "copilot",
      stateDirs: [join(home, ".copilot")],
      stateFileFamilies: [],
      command: "copilot",
      binaryInstallDirs: [],
    },
    {
      // Skills shared across agents; not a provider, but each reads it.
      providerId: "shared-skills",
      stateDirs: [join(home, ".agents")],
      stateFileFamilies: [],
      command: null,
      binaryInstallDirs: [],
    },
  ];
  for (const entry of declarations) {
    entry.stateDirs = unique(entry.stateDirs);
    entry.stateFileFamilies = unique(entry.stateFileFamilies);
    entry.binaryInstallDirs = unique(entry.binaryInstallDirs);
  }
  return declarations;
}
