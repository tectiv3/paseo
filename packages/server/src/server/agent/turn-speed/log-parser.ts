import type { TurnSpeedRow } from "./row.js";

// One model request: from the last input row (user message / tool result) to the end of the reply.
export interface ModelRequest {
  startAt: number;
  endAt: number;
  outputTokens: number;
}

// Streamed line by line and thrown away immediately: only timestamps, types, message ids and
// token counts are kept, never message text.
function* parseLines(text: string): Generator<Record<string, unknown>> {
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    if (text.charCodeAt(start) === 123 /* { */) {
      try {
        yield JSON.parse(text.slice(start, end)) as Record<string, unknown>;
      } catch {
        // Reading from mid-file can leave the first line truncated; skipping it is correct.
      }
    }
    start = end + 1;
  }
}

function timeOf(row: Record<string, unknown>): number | null {
  const at = typeof row.timestamp === "string" ? Date.parse(row.timestamp) : NaN;
  return Number.isFinite(at) ? at : null;
}

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>)[key] : undefined;
}

// Claude Code: one reply is split across several `assistant` rows sharing `message.id`;
// every other timestamped row (user / tool_result / attachment …) counts as input.
export function parseClaude(text: string): ModelRequest[] {
  const byId = new Map<string, ModelRequest | null>();
  let lastInputAt: number | null = null;
  for (const row of parseLines(text)) {
    const at = timeOf(row);
    if (at === null || row.isSidechain === true) continue;
    if (row.type !== "assistant") {
      lastInputAt = at;
      continue;
    }
    const message = row.message;
    const id = field(message, "id");
    if (typeof id !== "string" || field(message, "model") === "<synthetic>") continue;
    const output = field(field(message, "usage"), "output_tokens");
    if (!byId.has(id)) {
      // The input row of this request sits outside the read window, so the start is unknown:
      // drop it rather than invent a duration.
      byId.set(
        id,
        lastInputAt === null ? null : { startAt: lastInputAt, endAt: at, outputTokens: 0 },
      );
    }
    const request = byId.get(id);
    if (!request) continue;
    request.endAt = Math.max(request.endAt, at);
    if (typeof output === "number") request.outputTokens = Math.max(request.outputTokens, output);
  }
  return [...byId.values()].filter((request): request is ModelRequest => request !== null);
}

function isCodexOutput(payload: unknown): boolean {
  const type = field(payload, "type");
  if (typeof type !== "string") return false;
  if (type === "message") return field(payload, "role") === "assistant";
  return type === "reasoning" || type.endsWith("_call");
}

// Codex: every finished reply writes a `token_usage_record` carrying that reply's usage;
// the last model-input `response_item` (user message / tool output) before it is the start.
export function parseCodex(text: string): ModelRequest[] {
  const requests: ModelRequest[] = [];
  const seen = new Set<string>();
  let lastInputAt: number | null = null;
  let outputSeen = false;
  for (const row of parseLines(text)) {
    const at = timeOf(row);
    if (at === null) continue;
    if (row.type === "token_usage_record") {
      const responseId = field(row.payload, "response_id");
      const output = field(field(row.payload, "usage"), "output_tokens");
      const fresh = typeof responseId !== "string" || !seen.has(responseId);
      if (typeof responseId === "string") seen.add(responseId);
      // A request whose start is unknown (the input row sits outside the read window) is
      // dropped: no invented durations.
      if (fresh && typeof output === "number" && lastInputAt !== null) {
        requests.push({ startAt: lastInputAt, endAt: at, outputTokens: output });
      }
      lastInputAt = at;
      outputSeen = false;
      continue;
    }
    if (row.type !== "response_item") continue;
    if (isCodexOutput(row.payload)) outputSeen = true;
    else if (!outputSeen) lastInputAt = at;
  }
  return requests;
}

// Sums the requests falling inside this turn's window; null when there is nothing usable
// (no row is shown at all rather than a fabricated number).
export function summarize(
  provider: TurnSpeedRow["provider"],
  requests: ModelRequest[],
  turnStartedAt: number,
  turnEndedAt: number,
): TurnSpeedRow | null {
  let outputTokens = 0;
  let generationMs = 0;
  let count = 0;
  for (const request of requests) {
    const duration = request.endAt - request.startAt;
    if (request.outputTokens <= 0 || duration <= 0) continue;
    // The read starts before this turn did; the time window excludes the previous turn's requests.
    if (request.endAt < turnStartedAt || request.endAt > turnEndedAt + 10_000) continue;
    outputTokens += request.outputTokens;
    generationMs += duration;
    count += 1;
  }
  if (count === 0 || generationMs <= 0) return null;
  const tokensPerSecond = Math.round((outputTokens / generationMs) * 10_000) / 10;
  return { provider, outputTokens, generationMs, requests: count, tokensPerSecond };
}
