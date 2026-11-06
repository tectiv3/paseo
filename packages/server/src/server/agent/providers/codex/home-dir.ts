import { homedir } from "node:os";
import { join } from "node:path";

// Its own module so the sandbox launcher can resolve it without loading the Codex adapter.
export function resolveCodexHomeDir(env: NodeJS.ProcessEnv): string {
  return env.CODEX_HOME ?? join(homedir(), ".codex");
}
