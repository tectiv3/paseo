import path from "node:path";

import { resolvePaseoHome } from "../paseo-home.js";

/**
 * Directory holding the live-activity push state. The plugin used the same name under
 * `PASEO_HOME || ~/.paseo`, so keeping it means an existing install keeps its registered devices.
 */
export function liveActivityDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolvePaseoHome(env), "live-activity");
}
