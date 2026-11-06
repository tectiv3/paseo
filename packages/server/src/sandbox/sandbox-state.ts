export type SandboxMode = "seatbelt" | "off";

export interface SandboxState {
  mode: SandboxMode;
  hash: string | null;
}

export const SANDBOX_ENV = "PASEO_SANDBOX";
export const SANDBOX_HASH_ENV = "PASEO_SANDBOX_HASH";

// The launcher sets these for a sandboxed daemon tree and strips inherited values otherwise.
// They are a claim, not proof: an agent can edit its own environment.
export function readSandboxState(env: NodeJS.ProcessEnv = process.env): SandboxState {
  if (env[SANDBOX_ENV] !== "seatbelt") return { mode: "off", hash: null };
  return { mode: "seatbelt", hash: env[SANDBOX_HASH_ENV] || null };
}
