import { isTerminalProviderSubagentStatus } from "./control.js";
import type { ProviderSubagentDescriptor } from "./store.js";

/**
 * How long a terminal provider row keeps showing up in a list response after it settled. Long
 * enough to read a just-finished row in a popover, short enough that a parent's list is not a
 * permanent graveyard of runs the provider is done with.
 */
export const PROVIDER_SUBAGENT_TERMINAL_RETENTION_MS = 5 * 60 * 1000;

export interface ProviderSubagentListingContext {
  /**
   * Wall clock in epoch milliseconds. Deliberately the same clock the timeline stamps rows with:
   * `createdAt`/`updatedAt`/`terminalAt` are ISO strings from that clock, so there is one notion of
   * time and no per-process ticker to disagree with persisted data after a restart.
   */
  now: number;
  /** Whether the parent agent has no turn in flight. A row is never hidden mid-turn. */
  parentTurnEnded: boolean;
}

/**
 * Whether a stored row belongs in a list response. Only the listing is projected: the row stays
 * stored, so a timeline request or a control request naming it by id still resolves.
 */
export function isProviderSubagentListed(
  subagent: ProviderSubagentDescriptor,
  context: ProviderSubagentListingContext,
): boolean {
  if (!context.parentTurnEnded) return true;
  if (!isTerminalProviderSubagentStatus(subagent.status)) return true;
  const settledAt = subagent.terminalAt ?? subagent.updatedAt;
  const settledMs = Date.parse(settledAt);
  // An unreadable stamp is not evidence of age; keep the row rather than forget a run on a guess.
  if (Number.isNaN(settledMs)) return true;
  return context.now - settledMs < PROVIDER_SUBAGENT_TERMINAL_RETENTION_MS;
}

/** The list projection of stored rows; see `isProviderSubagentListed`. */
export function projectProviderSubagentListing(
  subagents: readonly ProviderSubagentDescriptor[],
  context: ProviderSubagentListingContext,
): ProviderSubagentDescriptor[] {
  return subagents.filter((subagent) => isProviderSubagentListed(subagent, context));
}
