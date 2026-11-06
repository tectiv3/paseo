import { homedir } from "node:os";
import { join, resolve as resolvePath } from "node:path";

// Its own module so the sandbox launcher can resolve it without loading the Pi adapter.
// `fallbackEnv` is the environment Pi inherits when `env` leaves the variable unset.
export function resolvePiAgentDir(
  env: Record<string, string | undefined> | undefined,
  fallbackEnv: Record<string, string | undefined> = process.env,
): string {
  const configured = env?.PI_CODING_AGENT_DIR?.trim() || fallbackEnv.PI_CODING_AGENT_DIR?.trim();
  if (!configured) {
    return join(homedir(), ".pi", "agent");
  }
  if (configured === "~") {
    return homedir();
  }
  if (configured.startsWith("~/")) {
    return resolvePath(homedir(), configured.slice(2));
  }
  return resolvePath(configured);
}
