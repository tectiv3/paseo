import type { PiUsage } from "./rpc-types.js";

/** Normalized per-run usage: run totals from a finished child, or a running child's sum. */
export interface PiSubagentUsage {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
  cost?: number;
  /** Tokens the last turn occupied, not a sum: it is a window reading. */
  contextTokens?: number;
  turns?: number;
}

export interface PiSubagentPresentationFacts {
  /** Agent running the child. The row's title carries the same name. */
  agent?: string;
  model?: string;
  usage?: PiSubagentUsage;
}

/**
 * Build the compact subtitle Pi exposes to provider-neutral clients:
 * `<agent> · <model> · <N>t · ctx <used> · ↑<in> ↓<out> · $<cost>`.
 *
 * The agent name leads because clients fall back to the title only when `subtitle` is null, so a
 * subtitle without it would delete the agent from the row. Every unknown part is dropped instead
 * of shown as a placeholder, and a subtitle that would only repeat the agent name is no subtitle.
 */
export function buildPiSubagentSubtitle(facts: PiSubagentPresentationFacts): string | undefined {
  const usage = facts.usage;
  const details = [
    readPart(facts.model),
    formatTurns(usage?.turns),
    formatContext(usage?.contextTokens),
    formatTokenDirections(usage),
    formatCost(usage?.cost),
  ].filter((part): part is string => part !== undefined);
  if (details.length === 0) return undefined;
  const agent = readPart(facts.agent);
  return (agent ? [agent, ...details] : details).join(" · ");
}

/**
 * Sums the usage of a child transcript's assistant messages. A transcript has no running totals,
 * and an interrupted turn persists with all-zero usage, so zeroed records are skipped whole.
 */
export class PiSubagentUsageAccumulator {
  private input = 0;
  private output = 0;
  private cacheRead = 0;
  private cacheWrite = 0;
  private cost = 0;
  private contextTokens = 0;
  private turns = 0;
  private model?: string;

  add(message: { model?: string; usage?: PiUsage }): void {
    const usage = message.usage;
    if (usage && isZeroUsage(usage)) return;
    this.turns += 1;
    this.model ??= readPart(message.model);
    if (!usage) return;
    this.input += usage.input ?? 0;
    this.output += usage.output ?? 0;
    this.cacheRead += usage.cacheRead ?? 0;
    this.cacheWrite += usage.cacheWrite ?? 0;
    this.cost += usage.cost?.total ?? 0;
    if (usage.totalTokens) this.contextTokens = usage.totalTokens;
  }

  facts(): Omit<PiSubagentPresentationFacts, "agent"> {
    return {
      ...(this.model ? { model: this.model } : {}),
      usage: {
        input: this.input,
        output: this.output,
        cacheRead: this.cacheRead,
        cacheWrite: this.cacheWrite,
        cost: this.cost,
        contextTokens: this.contextTokens,
        turns: this.turns,
      },
    };
  }
}

/** An errored or interrupted assistant record keeps its usage shape with every counter at zero. */
function isZeroUsage(usage: PiUsage): boolean {
  return (
    !usage.input &&
    !usage.output &&
    !usage.cacheRead &&
    !usage.cacheWrite &&
    !usage.totalTokens &&
    !usage.cost?.total
  );
}

function readPart(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function formatTurns(turns: number | undefined): string | undefined {
  if (!turns || turns <= 0) return undefined;
  return `${turns}t`;
}

function formatContext(contextTokens: number | undefined): string | undefined {
  if (!contextTokens || contextTokens <= 0) return undefined;
  return `ctx ${formatCount(contextTokens)}`;
}

function formatTokenDirections(usage: PiSubagentUsage | undefined): string | undefined {
  const parts = [
    usage?.input ? `↑${formatCount(usage.input)}` : undefined,
    usage?.output ? `↓${formatCount(usage.output)}` : undefined,
  ].filter((part): part is string => part !== undefined);
  return parts.length > 0 ? parts.join(" ") : undefined;
}

function formatCost(cost: number | undefined): string | undefined {
  if (!cost || cost <= 0) return undefined;
  // Four decimals are pi's own display width; below that they round real spend to $0.0000.
  if (cost < 0.0001) return `$${cost.toFixed(6)}`;
  return `$${cost.toFixed(cost < 0.01 ? 4 : 2)}`;
}

/** Matches pi's own token width so the subtitle reads like the child's footer. */
function formatCount(count: number): string {
  if (count < 1000) return String(Math.round(count));
  if (count < 10_000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
  return `${(count / 1_000_000).toFixed(1)}M`;
}
