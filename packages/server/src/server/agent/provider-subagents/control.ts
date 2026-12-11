/**
 * Provider subagent control vocabulary shared by the store, the providers that implement
 * controls, and the session handlers that expose them. This module imports nothing so the store
 * and the agent SDK can both depend on it without a cycle.
 */
export const PROVIDER_SUBAGENT_STATUSES = ["running", "completed", "failed", "canceled"] as const;
export type ProviderSubagentStatus = (typeof PROVIDER_SUBAGENT_STATUSES)[number];

/**
 * Statuses a run does not come back from. A listed row with one of these has stopped producing
 * anything; `running` is the only status that can still turn into something.
 */
export const PROVIDER_SUBAGENT_TERMINAL_STATUSES = ["completed", "failed", "canceled"] as const;

export function isTerminalProviderSubagentStatus(status: ProviderSubagentStatus): boolean {
  return (PROVIDER_SUBAGENT_TERMINAL_STATUSES as readonly ProviderSubagentStatus[]).includes(
    status,
  );
}

export const PROVIDER_SUBAGENT_CAPABILITIES = ["stop", "background"] as const;
export type ProviderSubagentCapability = (typeof PROVIDER_SUBAGENT_CAPABILITIES)[number];

/**
 * Why the daemon itself refused a control request. Machine-readable so a client branches on it
 * instead of matching reason prose; a provider refusal carries no code.
 */
export const PROVIDER_SUBAGENT_CONTROL_REFUSAL_CODES = [
  "subagent_missing",
  "no_control_channel",
  "no_control_id",
] as const;
export type ProviderSubagentControlRefusalCode =
  (typeof PROVIDER_SUBAGENT_CONTROL_REFUSAL_CODES)[number];

export type ProviderSubagentControlAction = ProviderSubagentCapability;

/** One row of a provider's control listing, keyed by the provider's own run id. */
export interface ProviderSubagentControlEntry {
  id: string;
  status: ProviderSubagentStatus;
  capabilities: ProviderSubagentCapability[];
}

export type ProviderSubagentControlOutcome =
  | { ok: true; id: string; status: ProviderSubagentStatus }
  | {
      ok: false;
      id: string;
      reason: string;
      /** Set when the adapter found no live control channel, never for a provider's own refusal. */
      code?: ProviderSubagentControlRefusalCode;
    };

/**
 * The reply an adapter reads back from its control channel. `runs` answers the internal `list`
 * operation used for capability refresh; the operation variant answers `stop`/`background`.
 */
export type ProviderSubagentControlReply =
  | { ok: true; runs: ProviderSubagentControlEntry[] }
  | { ok: true; id: string; status: ProviderSubagentStatus }
  | {
      ok: false;
      id: string;
      reason: string;
      /** A channel the adapter itself found dead; a provider's refusal carries no code. */
      code?: ProviderSubagentControlRefusalCode;
    };
