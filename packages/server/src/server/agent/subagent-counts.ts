import type { AgentSubagentCounts } from "@getpaseo/protocol/messages";
import type { AgentLifecycleStatus } from "@getpaseo/protocol/agent-lifecycle";
import type { ProviderSubagentStatus } from "./provider-subagents/control.js";

/**
 * A managed child, reduced to what the counters read. `archived` is carried rather than filtered
 * out by the caller so the "archived children are not counted" rule lives in one place.
 */
export interface ManagedChildCountSource {
  status: AgentLifecycleStatus;
  archived: boolean;
}

export interface SubagentCountSources {
  /** Every listed provider row for the parent; retired rows never reach here. */
  providerSubagents: readonly { status: ProviderSubagentStatus }[];
  managedChildren: readonly ManagedChildCountSource[];
}

/**
 * Provider statuses are the provider's vocabulary (`running|completed|failed|canceled`), managed
 * children carry the agent lifecycle (`initializing|idle|running|error|closed`). The mapping is
 * fixed: `running` counts `running`; `failed` counts `failed` and `error`; every other status a
 * child can hold counts toward `total` only.
 */
export function countSubagents(sources: SubagentCountSources): AgentSubagentCounts {
  const counts: AgentSubagentCounts = { running: 0, failed: 0, total: 0 };

  for (const subagent of sources.providerSubagents) {
    counts.total += 1;
    if (subagent.status === "running") counts.running += 1;
    if (subagent.status === "failed") counts.failed += 1;
  }

  for (const child of sources.managedChildren) {
    if (child.archived) continue;
    counts.total += 1;
    if (child.status === "running") counts.running += 1;
    if (child.status === "error") counts.failed += 1;
  }

  return counts;
}
