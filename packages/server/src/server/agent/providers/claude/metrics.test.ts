import type { SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { AgentStreamEvent } from "../../agent-sdk-types.js";
import { createTestLogger } from "../../../../test-utils/test-logger.js";
import { collectSessionTurnEvents } from "../test-utils/session-stream-adapter.js";
import { ClaudeAgentClient } from "./agent.js";
import { ClaudeRequestSpeedMeter, ClaudeResultMeter } from "./metrics.js";
import type { ClaudeQueryFactory } from "./query.js";

function result(fields: Record<string, unknown> = {}): SDKResultMessage {
  return {
    type: "result",
    subtype: "success",
    session_id: "metrics-session",
    duration_ms: 9_000,
    duration_api_ms: 6_000,
    ttft_ms: 800,
    is_error: false,
    num_turns: 3,
    result: "done",
    stop_reason: "end_turn",
    total_cost_usd: 0.05,
    usage: {
      input_tokens: 1_000,
      output_tokens: 600,
      cache_read_input_tokens: 3_000,
      cache_creation_input_tokens: 0,
    },
    modelUsage: {
      "claude-sonnet-4-6": { inputTokens: 1_000, outputTokens: 600 },
      "claude-haiku-4-5": { inputTokens: 500, outputTokens: 100 },
    },
    permission_denials: [],
    uuid: "result-1",
    ...fields,
  } as unknown as SDKResultMessage;
}

describe("Claude result metrics", () => {
  test("a turn reports its model, timing, steps, tokens and cache, and the session its totals", () => {
    const meter = new ClaudeResultMeter();
    meter.queryStarted();
    expect(meter.observe(result(), "claude-sonnet-4-6")).toEqual({
      turn: [
        { label: "Model", value: "claude-sonnet-4-6" },
        { label: "Elapsed", value: "9.0s" },
        { label: "TTFT", value: "0.8s" },
        { label: "Steps", value: "3" },
        { label: "Tokens", value: "1.0K ↑ · 600 ↓" },
        { label: "Cache", value: "75%", tone: "ok" },
        // The first result of a query carries earlier spend too, so its own cost is unknown.
      ],
      session: [
        // Every model the session called, the haiku side calls included.
        { label: "Tokens", value: "1.5K ↑ · 700 ↓" },
        { label: "Cache (last turn)", value: "75%", tone: "ok" },
        { label: "Cost", value: "$0.050" },
      ],
    });
  });

  test("a turn's cost is the change in the query's running total", () => {
    const meter = new ClaudeResultMeter();
    meter.queryStarted();
    meter.observe(result({ total_cost_usd: 0.05 }), null);
    const cost = (fields: Record<string, unknown>) =>
      meter.observe(result(fields), null).turn.find((metric) => metric.label === "Cost")?.value;
    expect(cost({ total_cost_usd: 0.08 })).toBe("$0.030");
    // A crashed run zeroes the total; the next turn counts from the last real total.
    expect(cost({ subtype: "error_during_execution", total_cost_usd: 0 })).toBeUndefined();
    expect(cost({ total_cost_usd: 0.1 })).toBe("$0.020");
    // A cleared session restarts the total.
    expect(cost({ total_cost_usd: 0.01 })).toBeUndefined();
    expect(cost({ total_cost_usd: 0.015 })).toBe("$0.005");
    meter.queryStarted();
    expect(cost({ total_cost_usd: 0.2 })).toBeUndefined();
  });

  test("an error result does not replace the session's totals", () => {
    const meter = new ClaudeResultMeter();
    expect(
      meter.observe(result({ subtype: "error_during_execution", total_cost_usd: 0 }), null).session,
    ).toBeNull();
  });

  test("missing or malformed values hide only their metrics", () => {
    const meter = new ClaudeResultMeter();
    expect(
      meter.observe(
        result({
          duration_api_ms: -1,
          ttft_ms: undefined,
          num_turns: 1,
          usage: { output_tokens: 5 },
          modelUsage: { broken: {} },
          total_cost_usd: Number.NaN,
        }),
        null,
      ),
    ).toEqual({ turn: [{ label: "Elapsed", value: "9.0s" }], session: [] });
  });
});

// A query that answers each prompt with init and a result, the way Claude Code does.
function resultQuery(results: Array<Record<string, unknown>>): ClaudeQueryFactory {
  return ({ prompt }) => {
    let turn = 0;
    const messages = (async function* () {
      if (typeof prompt === "string") throw new Error("Expected streaming input");
      for await (const _message of prompt) {
        yield {
          type: "system",
          subtype: "init",
          session_id: "metrics-session",
          permissionMode: "default",
          model: "claude-sonnet-4-6",
        };
        yield result({ uuid: `result-${turn}`, ...results[turn] });
        turn += 1;
      }
    })();
    return Object.assign(messages, {
      close: () => {
        void messages.return();
      },
      interrupt: async () => undefined,
      setModel: async () => undefined,
      setPermissionMode: async () => undefined,
      supportedModels: async () => [],
      supportedCommands: async () => [],
    }) as ReturnType<ClaudeQueryFactory>;
  };
}

test("completed Claude turns carry their metrics and update the session's", async () => {
  const client = new ClaudeAgentClient({
    logger: createTestLogger(),
    resolveBinary: async () => process.execPath,
    queryFactory: resultQuery([{ total_cost_usd: 0.05 }, { total_cost_usd: 0.09 }]),
  });
  const session = await client.createSession({ provider: "claude", cwd: process.cwd() });
  const events: AgentStreamEvent[] = [];
  session.subscribe((event) => events.push(event));
  try {
    await collectSessionTurnEvents(session, "first turn");
    const second = await collectSessionTurnEvents(session, "second turn");
    const completed = second.find((event) => event.type === "turn_completed");
    expect(completed?.type === "turn_completed" ? completed.metrics : undefined).toEqual([
      { label: "Model", value: "claude-sonnet-4-6" },
      { label: "Elapsed", value: "9.0s" },
      { label: "TTFT", value: "0.8s" },
      { label: "Steps", value: "3" },
      { label: "Tokens", value: "1.0K ↑ · 600 ↓" },
      { label: "Cache", value: "75%", tone: "ok" },
      { label: "Cost", value: "$0.040" },
    ]);
    // Session totals follow the turn's outcome.
    await expect
      .poll(() => events.filter((event) => event.type === "session_metrics_updated").at(1))
      .toMatchObject({
        metrics: [
          { label: "Tokens", value: "1.5K ↑ · 700 ↓" },
          { label: "Cache (last turn)", value: "75%", tone: "ok" },
          { label: "Cost", value: "$0.090" },
        ],
      });
  } finally {
    await session.close();
  }
});

describe("Claude request speed", () => {
  test("one request is its tokens over the time from the prompt to message_stop", () => {
    const meter = new ClaudeRequestSpeedMeter();
    meter.inputArrived(1_000);
    meter.requestStarted();
    meter.requestOutputTokens(300);
    meter.requestStopped(3_000);
    // 300 tokens in the 2s since the prompt, so the time to first token counts.
    expect(meter.metrics()).toEqual([{ label: "Speed", value: "~150 tok/s" }]);
  });

  test("tool time between requests is left out", () => {
    const meter = new ClaudeRequestSpeedMeter();
    meter.inputArrived(0);
    meter.requestStarted();
    meter.requestOutputTokens(100);
    meter.requestStopped(2_000);
    // The tool ran from 2s to 12s.
    meter.inputArrived(12_000);
    meter.requestStarted();
    meter.requestOutputTokens(300);
    meter.requestStopped(14_000);
    // 400 tokens over 2s + 2s.
    expect(meter.metrics()).toEqual([{ label: "Speed", value: "~100 tok/s" }]);
  });

  test("a request that follows another with no input between starts when that one ended", () => {
    const meter = new ClaudeRequestSpeedMeter();
    meter.inputArrived(0);
    meter.requestStarted();
    meter.requestOutputTokens(100);
    meter.requestStopped(2_000);
    meter.requestStarted();
    meter.requestOutputTokens(100);
    meter.requestStopped(3_000);
    // 200 tokens over 2s + 1s, not 2s + 3s.
    expect(meter.metrics()).toEqual([{ label: "Speed", value: "~67 tok/s" }]);
  });

  test("a request whose send time is known starts then, not at the earlier input", () => {
    const meter = new ClaudeRequestSpeedMeter();
    meter.inputArrived(0);
    // Claude spent 1s preparing the request.
    meter.requestStarted(1_000);
    meter.requestOutputTokens(100);
    meter.requestStopped(3_000);
    expect(meter.metrics()).toEqual([{ label: "Speed", value: "~50 tok/s" }]);
    expect(meter.modelTimeMs()).toBe(2_000);
  });

  test("the last message_delta of a request sets its tokens", () => {
    const meter = new ClaudeRequestSpeedMeter();
    meter.inputArrived(0);
    meter.requestStarted();
    meter.requestOutputTokens(50);
    meter.requestOutputTokens(200);
    meter.requestStopped(1_000);
    expect(meter.metrics()).toEqual([{ label: "Speed", value: "~200 tok/s" }]);
  });

  test("a request without a message_stop is discarded", () => {
    const meter = new ClaudeRequestSpeedMeter();
    meter.inputArrived(0);
    meter.requestStarted();
    meter.requestOutputTokens(9_999);
    // Interrupted: the next request starts without the first having stopped.
    meter.requestStarted();
    meter.requestOutputTokens(100);
    meter.requestStopped(2_000);
    // Only the second request's 100 tokens count, over the 2s since the prompt.
    expect(meter.metrics()).toEqual([{ label: "Speed", value: "~50 tok/s" }]);
  });

  test("a request without tokens, a start or a duration is left out", () => {
    const meter = new ClaudeRequestSpeedMeter();
    // No prompt yet, so the start is unknown.
    meter.requestStarted();
    meter.requestOutputTokens(500);
    meter.requestStopped(1_000);
    expect(meter.metrics()).toEqual([]);

    meter.inputArrived(2_000);
    meter.requestStarted();
    meter.requestStopped(3_000);
    meter.inputArrived(4_000);
    meter.requestStarted();
    meter.requestOutputTokens(0);
    meter.requestStopped(5_000);
    meter.inputArrived(6_000);
    meter.requestStarted();
    meter.requestOutputTokens(100);
    meter.requestStopped(6_000);
    expect(meter.metrics()).toEqual([]);

    // A usable request still counts when its neighbours are not.
    meter.inputArrived(7_000);
    meter.requestStarted();
    meter.requestOutputTokens(100);
    meter.requestStopped(8_000);
    expect(meter.metrics()).toEqual([{ label: "Speed", value: "~100 tok/s" }]);
  });

  test("a rate no model could reach is left out", () => {
    const meter = new ClaudeRequestSpeedMeter();
    meter.inputArrived(0);
    meter.requestStarted();
    meter.requestOutputTokens(100_000);
    meter.requestStopped(1_000);
    expect(meter.metrics()).toEqual([]);
  });

  test("reset forgets the turn", () => {
    const meter = new ClaudeRequestSpeedMeter();
    meter.inputArrived(0);
    meter.requestStarted();
    meter.requestOutputTokens(100);
    meter.requestStopped(1_000);
    meter.reset();
    expect(meter.metrics()).toEqual([]);
    // The next turn's first request cannot borrow the old turn's end time or prompt.
    meter.requestStarted();
    meter.requestOutputTokens(100);
    meter.requestStopped(2_000);
    expect(meter.metrics()).toEqual([]);
  });

  test("the turn's metrics take their speed and model time from the measured requests", () => {
    const requests = new ClaudeRequestSpeedMeter();
    requests.inputArrived(0);
    requests.requestStarted();
    requests.requestOutputTokens(100);
    requests.requestStopped(2_000);
    const meter = new ClaudeResultMeter();
    meter.queryStarted();
    // The SDK's API time is a running total for the query, so a later turn's is far too long.
    const later = result({ duration_api_ms: 60_000 });
    expect(meter.observe(later, "claude-sonnet-4-6", requests).turn).toEqual([
      { label: "Model", value: "claude-sonnet-4-6" },
      { label: "Speed", value: "~50 tok/s" },
      { label: "Elapsed", value: "9.0s" },
      { label: "Model time", value: "2.0s" },
      { label: "TTFT", value: "0.8s" },
      { label: "Steps", value: "3" },
      { label: "Tokens", value: "1.0K ↑ · 600 ↓" },
      { label: "Cache", value: "75%", tone: "ok" },
    ]);
    // Without a model there is nothing to follow, so Speed leads.
    expect(meter.observe(result(), null, requests).turn[0]).toEqual({
      label: "Speed",
      value: "~50 tok/s",
    });
  });
});

function streamEvent(event: Record<string, unknown>, parentToolUseId: string | null = null) {
  return {
    type: "stream_event",
    event,
    parent_tool_use_id: parentToolUseId,
    session_id: "metrics-session",
    uuid: `stream-${Math.random()}`,
  };
}

function requestEvents(
  tokens: number | null,
  clockMs: { start: number; stop: number; ttft?: number },
  parentToolUseId: string | null = null,
): Array<{ at: number; message: Record<string, unknown> }> {
  return [
    {
      at: clockMs.start,
      message: {
        ...streamEvent(
          { type: "message_start", message: { id: `m-${clockMs.start}`, usage: {} } },
          parentToolUseId,
        ),
        ...(clockMs.ttft === undefined ? {} : { ttft_ms: clockMs.ttft }),
      },
    },
    ...(tokens === null
      ? []
      : [
          {
            at: clockMs.start,
            message: streamEvent(
              { type: "message_delta", delta: {}, usage: { output_tokens: tokens } },
              parentToolUseId,
            ),
          },
        ]),
    { at: clockMs.stop, message: streamEvent({ type: "message_stop" }, parentToolUseId) },
  ];
}

function toolResultMessage(at: number) {
  return {
    at,
    message: {
      type: "user",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: "tool-1", content: "ok" }],
      },
      parent_tool_use_id: null,
      session_id: "metrics-session",
      uuid: `tool-result-${at}`,
    },
  };
}

// A query that plays a scripted turn on a fake clock, so timings are exact.
function scriptedQuery(
  turns: Array<Array<{ at: number; message: Record<string, unknown> }>>,
  initAt: number[],
): ClaudeQueryFactory {
  return ({ prompt }) => {
    let turn = 0;
    const messages = (async function* () {
      if (typeof prompt === "string") throw new Error("Expected streaming input");
      for await (const _message of prompt) {
        const steps = turns[turn] ?? [];
        vi.setSystemTime(initAt[turn] ?? Date.now());
        yield {
          type: "system",
          subtype: "init",
          session_id: "metrics-session",
          permissionMode: "default",
          model: "claude-sonnet-4-6",
        };
        for (const step of steps) {
          vi.setSystemTime(step.at);
          yield step.message;
        }
        yield result({ uuid: `result-${turn}`, total_cost_usd: 0.05 * (turn + 1) });
        turn += 1;
      }
    })();
    return Object.assign(messages, {
      close: () => {
        void messages.return();
      },
      interrupt: async () => undefined,
      setModel: async () => undefined,
      setPermissionMode: async () => undefined,
      supportedModels: async () => [],
      supportedCommands: async () => [],
    }) as ReturnType<ClaudeQueryFactory>;
  };
}

function completedMetrics(events: AgentStreamEvent[]) {
  const completed = events.find((event) => event.type === "turn_completed");
  return completed?.type === "turn_completed" ? completed.metrics : undefined;
}

describe("Claude turns report their speed", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("from the live stream, with tool time and subagents left out, and fresh each turn", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const T0 = 1_000_000;
    // The prompt is sent 3s before Claude has started up, and none of that is model time.
    vi.setSystemTime(T0 - 3_000);
    const client = new ClaudeAgentClient({
      logger: createTestLogger(),
      resolveBinary: async () => process.execPath,
      queryFactory: scriptedQuery(
        [
          [
            // Claude prepares for 1s, then 100 tokens in 2s, the first of them after 0.5s.
            ...requestEvents(100, { start: T0 + 1_500, stop: T0 + 3_000, ttft: 500 }),
            // The tool runs for 10s.
            toolResultMessage(T0 + 12_000),
            // 300 tokens in the next 2s. The subagent's request in the middle is ignored.
            ...requestEvents(5_000, { start: T0 + 12_500, stop: T0 + 13_000 }, "task-1"),
            ...requestEvents(300, { start: T0 + 12_000, stop: T0 + 14_000 }),
          ],
          // Nothing usable: the stream carries no token count.
          requestEvents(null, { start: T0 + 20_000, stop: T0 + 21_000 }),
        ],
        [T0, T0 + 20_000],
      ),
    });
    const session = await client.createSession({ provider: "claude", cwd: process.cwd() });
    try {
      const first = await collectSessionTurnEvents(session, "first turn");
      expect(completedMetrics(first)?.slice(0, 4)).toEqual([
        { label: "Model", value: "claude-sonnet-4-6" },
        { label: "Speed", value: "~100 tok/s" },
        { label: "Elapsed", value: "9.0s" },
        { label: "Model time", value: "4.0s" },
      ]);
      vi.setSystemTime(T0 + 19_000);
      const second = await collectSessionTurnEvents(session, "second turn");
      expect(completedMetrics(second)?.map((metric) => metric.label)).toEqual([
        "Model",
        "Elapsed",
        "TTFT",
        "Steps",
        "Tokens",
        "Cache",
        "Cost",
      ]);
    } finally {
      await session.close();
    }
  });
});
