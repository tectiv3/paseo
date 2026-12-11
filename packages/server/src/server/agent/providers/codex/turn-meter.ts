import type { AgentMetric } from "../../agent-sdk-types.js";
import { measuredTurnMetrics, TurnMeter, type MeasuredTokens } from "../turn-metrics.js";

/**
 * Item types that run locally between two model requests. Items the model writes
 * (agent message, reasoning) and server-side ones (web search, image generation)
 * take no local time, so they are left out.
 */
const LOCAL_TOOL_ITEM_TYPES: ReadonlySet<string> = new Set([
  "commandExecution",
  "fileChange",
  "mcpToolCall",
  "dynamicToolCall",
  "collabAgentToolCall",
  "imageView",
  "sleep",
]);

export function isCodexLocalToolItemType(type: string | undefined): boolean {
  return type !== undefined && LOCAL_TOOL_ITEM_TYPES.has(type);
}

interface CodexTokenBreakdown {
  input: number;
  cachedInput: number;
  output: number;
  total: number;
}

function readBreakdown(value: unknown): CodexTokenBreakdown | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const read = (key: string) => {
    const field = record[key];
    return typeof field === "number" && Number.isFinite(field) && field >= 0 ? field : null;
  };
  const input = read("inputTokens");
  const cachedInput = read("cachedInputTokens");
  const output = read("outputTokens");
  if (input === null || cachedInput === null || output === null) return null;
  return { input, cachedInput, output, total: read("totalTokens") ?? input + output };
}

function breakdownKey(breakdown: CodexTokenBreakdown): string {
  return `${breakdown.input}:${breakdown.cachedInput}:${breakdown.output}:${breakdown.total}`;
}

interface ToolRun {
  startedAt: number;
  endedAt: number | null;
}

/**
 * Meters a Codex turn. Codex reports no per-request timing, so each
 * `thread/tokenUsage/updated` ends one model request, and the next one begins when
 * the tools that response called have finished (or at the usage, with none).
 *
 * Codex starts a tool as soon as the response's call item is done, and a rollout shows
 * the usage after the tool's output. A tool started since the previous usage therefore
 * belongs to the response that usage reports: that response's generation ended when its
 * last tool started, and its tools never shorten its own request. The caller feeds it
 * root-thread notifications only.
 */
export class CodexTurnMeter {
  private readonly meter = new TurnMeter();
  private active = false;
  private requestStartedAt = 0;
  private promptAccepted = false;
  /** Tools started since the last usage: the response that usage will report called them. */
  private pendingTools = new Map<string, ToolRun>();
  /** Tools of the response the last usage reported; their ends start the next request. */
  private reportedTools = new Map<string, ToolRun>();
  /** Kept across turns: totals are cumulative for the thread, so a replay of them is a repeat. */
  private lastTotalKey: string | null = null;

  begin(now: number): void {
    this.meter.begin(now);
    this.active = true;
    this.requestStartedAt = now;
    this.promptAccepted = false;
    this.pendingTools = new Map();
    this.reportedTools = new Map();
  }

  /**
   * Codex can spend seconds starting up before it takes the turn's prompt, and none of that is
   * model time. Only the first prompt counts: one steered in later can land mid-request.
   */
  userMessage(now: number): void {
    if (!this.active || this.promptAccepted) return;
    this.promptAccepted = true;
    this.requestStartedAt = now;
  }

  reset(): void {
    this.meter.reset();
    this.active = false;
    this.pendingTools = new Map();
    this.reportedTools = new Map();
  }

  toolStarted(id: string, now: number): void {
    if (!this.active) return;
    this.meter.toolStarted(id, now);
    this.pendingTools.set(id, { startedAt: now, endedAt: null });
  }

  toolEnded(id: string, now: number): void {
    if (!this.active) return;
    this.meter.toolEnded(id, now);
    const reported = this.reportedTools.get(id);
    if (reported) {
      reported.endedAt = now;
      this.requestStartedAt = Math.max(this.requestStartedAt, now);
      return;
    }
    const pending = this.pendingTools.get(id);
    if (pending) pending.endedAt = now;
  }

  /**
   * One `thread/tokenUsage/updated` payload. Codex's `inputTokens` includes
   * `cachedInputTokens` and `outputTokens` includes reasoning, so the uncached input
   * is their difference.
   */
  tokenUsage(params: { tokenUsage: unknown; model: string | null }, now: number): void {
    const usage =
      typeof params.tokenUsage === "object" && params.tokenUsage !== null
        ? (params.tokenUsage as Record<string, unknown>)
        : null;
    const total = readBreakdown(usage?.total);
    const totalKey = total ? breakdownKey(total) : null;
    // Codex repeats a notification, with unchanged totals, when it re-reports a response.
    if (totalKey !== null && totalKey === this.lastTotalKey) return;
    if (totalKey !== null) this.lastTotalKey = totalKey;
    if (!this.active) return;
    const last = readBreakdown(usage?.last);
    if (!last) return;
    const tools = [...this.pendingTools.values()];
    const generationEndedAt =
      tools.length > 0 ? Math.min(now, Math.max(...tools.map((tool) => tool.startedAt))) : now;
    const tokens: MeasuredTokens = {
      input: Math.max(0, last.input - last.cachedInput),
      output: last.output,
      cacheRead: last.cachedInput,
      cacheWrite: 0,
    };
    this.meter.step(
      {
        model: params.model,
        tokens,
        costUsd: null,
        durationMs: Math.max(0, generationEndedAt - this.requestStartedAt),
        ttftMs: null,
        endedAt: now,
      },
      now,
    );
    // Tools still running move the start later when they end.
    const endedAt = tools.flatMap((tool) => (tool.endedAt === null ? [] : [tool.endedAt]));
    this.requestStartedAt = tools.length === 0 ? now : Math.max(generationEndedAt, ...endedAt);
    this.reportedTools = this.pendingTools;
    this.pendingTools = new Map();
  }

  /** The finished turn's metrics, empty when no request was measured. */
  finish(now: number): AgentMetric[] {
    if (!this.active) return [];
    const metrics = measuredTurnMetrics(this.meter.finish(now));
    this.reset();
    return metrics;
  }
}
