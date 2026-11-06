import { homedir } from "node:os";
import type { PidLockInfo } from "../server/pid-lock.js";
import {
  readSandboxConfig,
  sandboxConfigHash,
  sandboxConfigPath,
  type SandboxConfig,
} from "./sandbox-config.js";
import { readSandboxState, type SandboxMode } from "./sandbox-state.js";

export interface SandboxStatus {
  /** `seatbelt (<hash>)` or `off`, from the running instance's pid lock. Advisory. */
  running: string;
  /** What `sandbox.json` would start now, or the reason it cannot be read. */
  configured: string;
  restartRequired: boolean;
}

function label(mode: "seatbelt" | "off", hash: string | null): string {
  return mode === "seatbelt" ? `seatbelt (${hash ?? "unknown"})` : "off";
}

export async function describeSandboxStatus(
  instance: Pick<PidLockInfo, "sandbox"> | null,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SandboxStatus> {
  const running = instance
    ? label(instance.sandbox?.mode ?? "off", instance.sandbox?.hash ?? null)
    : "off";
  let configured: string;
  try {
    const config = await readSandboxConfig(sandboxConfigPath(env));
    configured = config.enabled ? label("seatbelt", sandboxConfigHash(config, homedir())) : "off";
  } catch (error) {
    return { running, configured: `invalid: ${(error as Error).message}`, restartRequired: false };
  }
  return { running, configured, restartRequired: instance !== null && running !== configured };
}

export const SANDBOX_RESTART_HINT =
  "sandbox.json differs from the running daemon's sandbox. Run `paseo daemon stop` then `paseo daemon start` to apply it; `restart` keeps the running profile and closes no terminals.";

export interface SandboxReport {
  mode: SandboxMode;
  hash: string | null;
  configFile: string;
  config: SandboxConfig | null;
  configError: string | null;
  restartRequired: boolean;
}

/**
 * What the running daemon reports to its clients. The mode is the daemon's own environment, set
 * by the launcher; the config is read from `sandbox.json`, which a sandboxed daemon may read.
 */
export async function readSandboxReport(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): Promise<SandboxReport> {
  const state = readSandboxState(env);
  const configFile = sandboxConfigPath(env, home);
  try {
    const config = await readSandboxConfig(configFile);
    const configuredHash = config.enabled ? sandboxConfigHash(config, home) : null;
    const running = state.mode === "seatbelt" ? state.hash : null;
    return {
      mode: state.mode,
      hash: state.hash,
      configFile,
      config,
      configError: null,
      restartRequired: running !== configuredHash,
    };
  } catch (error) {
    return {
      mode: state.mode,
      hash: state.hash,
      configFile,
      config: null,
      configError: (error as Error).message,
      restartRequired: false,
    };
  }
}
