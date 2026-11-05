/**
 * Provider subagent control vocabulary shared by the store, the providers that implement
 * controls, and the session handlers that expose them. This module imports nothing so the store
 * and the agent SDK can both depend on it without a cycle.
 */
export const PROVIDER_SUBAGENT_STATUSES = ["running", "completed", "failed", "canceled"] as const;
export type ProviderSubagentStatus = (typeof PROVIDER_SUBAGENT_STATUSES)[number];

export const PROVIDER_SUBAGENT_CAPABILITIES = ["stop", "background"] as const;
export type ProviderSubagentCapability = (typeof PROVIDER_SUBAGENT_CAPABILITIES)[number];

export type ProviderSubagentControlAction = ProviderSubagentCapability;

/** One row of a provider's control listing, keyed by the provider's own run id. */
export interface ProviderSubagentControlEntry {
  id: string;
  status: ProviderSubagentStatus;
  capabilities: ProviderSubagentCapability[];
}

export type ProviderSubagentControlOutcome =
  | { ok: true; id: string; status: ProviderSubagentStatus }
  | { ok: false; id: string; reason: string };

/**
 * The reply an adapter reads back from its control channel. `runs` answers the internal `list`
 * operation used for capability refresh; the operation variant answers `stop`/`background`.
 */
export type ProviderSubagentControlReply =
  | { ok: true; runs: ProviderSubagentControlEntry[] }
  | { ok: true; id: string; status: ProviderSubagentStatus }
  | { ok: false; id: string; reason: string };
