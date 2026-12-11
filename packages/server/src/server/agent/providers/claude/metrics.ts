import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentMetric } from "../../agent-sdk-types.js";
import { formatMetricDuration, formatMetricRate } from "../metrics.js";
import { cacheMetric, costMetric, type MeasuredTokens, tokensMetric } from "../turn-metrics.js";

/**
 * Turn and session metrics from Claude Code's result message, which ends every turn.
 * Transcripts do not record results, so replayed history has no turn metrics.
 */

function amount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function duration(label: string, ms: number | null): AgentMetric[] {
  const value = ms === null ? null : formatMetricDuration(ms);
  return value ? [{ label, value }] : [];
}

/** The main loop's tokens for the turn; subagents and side calls are not included. */
function turnTokens(result: SDKResultMessage): MeasuredTokens | null {
  const usage = result.usage;
  const input = amount(usage?.input_tokens);
  const output = amount(usage?.output_tokens);
  if (input === null || output === null) return null;
  return {
    input,
    output,
    cacheRead: amount(usage.cache_read_input_tokens) ?? 0,
    cacheWrite: amount(usage.cache_creation_input_tokens) ?? 0,
  };
}

/** Every model the session called, subagents included, since the SDK started counting. */
function sessionTokens(result: SDKResultMessage): { input: number; output: number } | null {
  let input = 0;
  let output = 0;
  for (const usage of Object.values(result.modelUsage ?? {})) {
    const modelInput = amount(usage?.inputTokens);
    const modelOutput = amount(usage?.outputTokens);
    if (modelInput === null || modelOutput === null) return null;
    input += modelInput;
    output += modelOutput;
  }
  return { input, output };
}

export interface ClaudeResultMetrics {
  turn: AgentMetric[];
  /** Null for a result whose totals are not the session's: Claude zeroes them on a crash. */
  session: AgentMetric[] | null;
}

/**
 * Reads results in the order one query() reports them. The SDK reports cost as a
 * running total for the query, so a turn's cost is the change since the last result.
 */
export class ClaudeResultMeter {
  private totalCostUsd: number | null = null;

  /** A new query() may start its running total from a saved one, so no change is known yet. */
  queryStarted(): void {
    this.totalCostUsd = null;
  }

  /** `requests` supplies the speed and model time, which a result cannot give for one turn. */
  observe(
    result: SDKResultMessage,
    model: string | null,
    requests?: ClaudeRequestSpeedMeter,
  ): ClaudeResultMetrics {
    const total = amount(result.total_cost_usd);
    const previous = this.totalCostUsd;
    // A crashed run reports zero; keep counting from the last real total.
    if (total !== null && total > 0) this.totalCostUsd = total;
    const turnCost =
      total !== null && previous !== null && total >= previous ? total - previous : null;
    const tokens = turnTokens(result);
    const steps = amount(result.num_turns);
    const turn = [
      ...(model ? [{ label: "Model", value: model }] : []),
      ...(requests?.metrics() ?? []),
      ...duration("Elapsed", amount(result.duration_ms)),
      ...duration("Model time", requests?.modelTimeMs() ?? null),
      ...duration("TTFT", "ttft_ms" in result ? amount(result.ttft_ms) : null),
      ...(steps !== null && steps > 1 ? [{ label: "Steps", value: String(steps) }] : []),
      ...(tokens ? [...tokensMetric(tokens), ...cacheMetric(tokens, "Cache")] : []),
      ...costMetric(turnCost),
    ];
    if (result.subtype !== "success") return { turn, session: null };
    const totals = sessionTokens(result);
    return {
      turn,
      session: [
        ...(totals ? tokensMetric(totals) : []),
        ...(tokens ? cacheMetric(tokens, "Cache (last turn)") : []),
        ...costMetric(total),
      ],
    };
  }
}

interface OpenRequest {
  startedAt: number;
  outputTokens: number | null;
}

/**
 * Times the model requests of one turn from the live stream. The result message's
 * `duration_api_ms` is a running total for the query, so it cannot time a turn.
 * Callers pass wall-clock milliseconds, taken when each message arrives.
 */
export class ClaudeRequestSpeedMeter {
  private inputAt: number | null = null;
  private lastRequestEnd: number | null = null;
  private open: OpenRequest | null = null;
  private tokens = 0;
  private durationMs = 0;

  reset(): void {
    this.inputAt = null;
    this.lastRequestEnd = null;
    this.open = null;
    this.tokens = 0;
    this.durationMs = 0;
  }

  /** The turn's prompt or a tool result reached the model. */
  inputArrived(atMs: number): void {
    this.inputAt = atMs;
  }

  requestStarted(sentAtMs?: number): void {
    // The wait for the first token counts, so a request starts when it was sent. Without a send
    // time that is taken as its input, or the previous request's end when nothing came between.
    this.open = {
      startedAt: Math.max(
        this.inputAt ?? Number.NEGATIVE_INFINITY,
        this.lastRequestEnd ?? Number.NEGATIVE_INFINITY,
        sentAtMs ?? Number.NEGATIVE_INFINITY,
      ),
      outputTokens: null,
    };
  }

  requestOutputTokens(tokens: number): void {
    if (this.open) this.open.outputTokens = tokens;
  }

  requestStopped(atMs: number): void {
    const request = this.open;
    this.open = null;
    if (!request) return;
    this.lastRequestEnd = atMs;
    const { startedAt, outputTokens } = request;
    if (!Number.isFinite(startedAt) || !outputTokens || outputTokens <= 0 || atMs <= startedAt)
      return;
    this.tokens += outputTokens;
    this.durationMs += atMs - startedAt;
  }

  modelTimeMs(): number | null {
    return this.durationMs > 0 ? this.durationMs : null;
  }

  metrics(): AgentMetric[] {
    if (this.tokens <= 0 || this.durationMs <= 0) return [];
    const value = formatMetricRate(this.tokens / (this.durationMs / 1000));
    return value ? [{ label: "Speed", value }] : [];
  }
}
