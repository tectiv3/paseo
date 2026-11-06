import { readSandboxState } from "./sandbox-state.js";

export const PS_HELPER_ENV = "PASEO_PS_HELPER";

/**
 * The command that answers the daemon's two `ps` queries. Inside the Seatbelt sandbox /bin/ps
 * cannot run (it is setuid root and sandbox-exec refuses setuid binaries), so the launcher
 * points `PASEO_PS_HELPER` at a stand-in that prints the same columns. The sandbox claim comes
 * from the launcher too, so an unsandboxed process never picks the helper up.
 */
export function processTableCommand(env: NodeJS.ProcessEnv = process.env): string {
  if (readSandboxState(env).mode !== "seatbelt") return "ps";
  return env[PS_HELPER_ENV] || "ps";
}
