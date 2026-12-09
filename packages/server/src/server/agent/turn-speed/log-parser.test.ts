import { describe, expect, test } from "vitest";

import { parseClaude, parseCodex, summarize } from "./log-parser.js";

// Session logs are single-line JSON records; fixtures keep that shape so the parser sees what it
// sees in a real file.
function jsonl(rows: readonly object[]): string {
  return rows.map((row) => `${JSON.stringify(row)}\n`).join("");
}

function ts(offsetMs: number): string {
  return new Date(Date.UTC(2026, 0, 1, 12, 0, 0) + offsetMs).toISOString();
}

function claudeUser(offsetMs: number, extra: Record<string, unknown> = {}): object {
  return {
    parentUuid: null,
    isSidechain: false,
    userType: "external",
    cwd: "/Users/me/project",
    sessionId: "11111111-2222-3333-4444-555555555555",
    version: "2.0.1",
    type: "user",
    message: { role: "user", content: [{ type: "text", text: "do the thing" }] },
    uuid: `user-${offsetMs}`,
    timestamp: ts(offsetMs),
    ...extra,
  };
}

function claudeAssistant(
  offsetMs: number,
  messageId: string,
  outputTokens: number | undefined,
  extra: Record<string, unknown> = {},
): object {
  return {
    parentUuid: `user-${offsetMs}`,
    isSidechain: false,
    userType: "external",
    cwd: "/Users/me/project",
    sessionId: "11111111-2222-3333-4444-555555555555",
    version: "2.0.1",
    type: "assistant",
    requestId: "req_011CUu",
    message: {
      id: messageId,
      type: "message",
      role: "assistant",
      model: "claude-opus-4-1-20250805",
      content: [{ type: "thinking", thinking: "…" }],
      stop_reason: null,
      usage:
        outputTokens === undefined
          ? { input_tokens: 12, cache_read_input_tokens: 0 }
          : { input_tokens: 12, cache_read_input_tokens: 0, output_tokens: outputTokens },
    },
    uuid: `${messageId}-${offsetMs}`,
    timestamp: ts(offsetMs),
    ...extra,
  };
}

function codexRow(type: string, offsetMs: number, payload: unknown): object {
  return { timestamp: ts(offsetMs), type, payload };
}

function codexSessionMeta(): object {
  return codexRow("session_meta", 0, {
    id: "01a20ac1-d94b-73b2-9b01-0493d8ef7065",
    timestamp: ts(0),
    cwd: "/Users/me/project",
    originator: "codex_cli_rs",
    cli_version: "0.50.0",
    source: "cli",
  });
}

function codexUsage(offsetMs: number, responseId: string, outputTokens: number): object {
  return codexRow("token_usage_record", offsetMs, {
    response_id: responseId,
    usage: { input_tokens: 1500, output_tokens: outputTokens, total_tokens: 1500 + outputTokens },
  });
}

describe("parseClaude", () => {
  test("groups the message-id rows of one reply into a single request", () => {
    // A reply arrives as several assistant rows sharing message.id, each repeating the same usage.
    const requests = parseClaude(
      jsonl([
        claudeUser(0),
        claudeAssistant(2_000, "msg_A", 381),
        claudeAssistant(2_006, "msg_A", 381),
        claudeAssistant(3_000, "msg_A", 381),
      ]),
    );

    expect(requests).toEqual([
      { startAt: Date.parse(ts(0)), endAt: Date.parse(ts(3_000)), outputTokens: 381 },
    ]);
  });

  test("skips sidechain rows and <synthetic> rows", () => {
    const requests = parseClaude(
      jsonl([
        claudeUser(0),
        // A sidechain (sub-agent) transcript is not this conversation's generation.
        claudeUser(500, { isSidechain: true }),
        claudeAssistant(1_000, "msg_side", 900, { isSidechain: true }),
        // A synthetic message is daemon-authored text, not a model reply.
        claudeAssistant(1_500, "msg_synth", 0, {
          message: {
            id: "msg_synth",
            type: "message",
            role: "assistant",
            model: "<synthetic>",
            content: [{ type: "text", text: "No response requested." }],
            usage: { input_tokens: 0, output_tokens: 0 },
          },
        }),
        claudeAssistant(2_000, "msg_real", 50),
      ]),
    );

    expect(requests).toEqual([
      { startAt: Date.parse(ts(0)), endAt: Date.parse(ts(2_000)), outputTokens: 50 },
    ]);
  });

  test("drops a reply whose input row is outside the read window", () => {
    // Reading from mid-file leaves the first reply without a preceding input row: it is dropped
    // (no duration can be derived), while the reply that does have one is kept.
    const requests = parseClaude(
      jsonl([
        claudeAssistant(0, "msg_orphan", 700),
        claudeUser(1_000),
        claudeAssistant(2_000, "msg_known", 120),
      ]),
    );

    expect(requests).toEqual([
      { startAt: Date.parse(ts(1_000)), endAt: Date.parse(ts(2_000)), outputTokens: 120 },
    ]);
  });

  test("ignores pseudo-types and lines truncated by a mid-file read", () => {
    const text = [
      JSON.stringify({ type: "last-prompt" }),
      JSON.stringify({ type: "permission-mode", timestamp: ts(0) }),
      '{"type":"assistant","timestamp":"2026-01-01T12:00:0',
      JSON.stringify(claudeUser(0)),
      JSON.stringify(claudeAssistant(1_000, "msg_A", 40)),
      "",
    ].join("\n");

    expect(parseClaude(text)).toEqual([
      { startAt: Date.parse(ts(0)), endAt: Date.parse(ts(1_000)), outputTokens: 40 },
    ]);
  });
});

describe("parseCodex", () => {
  test("takes one request per token_usage_record and dedupes a repeated response_id", () => {
    const requests = parseCodex(
      jsonl([
        codexSessionMeta(),
        codexRow("response_item", 500, {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "do the thing" }],
        }),
        codexRow("response_item", 1_000, { type: "reasoning", summary: [], content: null }),
        codexRow("response_item", 1_200, {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "on it" }],
        }),
        codexUsage(2_000, "resp_1", 216),
        codexRow("response_item", 2_500, {
          type: "custom_tool_call_output",
          call_id: "c1",
          output: "ok",
        }),
        codexUsage(3_000, "resp_2", 197),
        codexRow("response_item", 3_500, {
          type: "custom_tool_call_output",
          call_id: "c2",
          output: "ok",
        }),
        // The same response written twice must not be summed twice.
        codexUsage(3_600, "resp_2", 197),
      ]),
    );

    expect(requests).toEqual([
      { startAt: Date.parse(ts(500)), endAt: Date.parse(ts(2_000)), outputTokens: 216 },
      { startAt: Date.parse(ts(2_500)), endAt: Date.parse(ts(3_000)), outputTokens: 197 },
    ]);
  });

  test("drops a usage record whose input row is outside the read window", () => {
    const requests = parseCodex(
      jsonl([
        codexUsage(1_000, "resp_orphan", 100),
        codexRow("response_item", 1_500, {
          type: "custom_tool_call_output",
          call_id: "c1",
          output: "ok",
        }),
        codexUsage(2_000, "resp_known", 50),
      ]),
    );

    expect(requests).toEqual([
      { startAt: Date.parse(ts(1_500)), endAt: Date.parse(ts(2_000)), outputTokens: 50 },
    ]);
  });

  test("does not treat a model-output row as the start of a request", () => {
    const requests = parseCodex(
      jsonl([
        codexRow("response_item", 0, {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "go" }],
        }),
        codexRow("response_item", 500, {
          type: "custom_tool_call",
          name: "shell",
          arguments: "{}",
        }),
        codexUsage(1_000, "resp_1", 75),
      ]),
    );

    expect(requests).toEqual([
      { startAt: Date.parse(ts(0)), endAt: Date.parse(ts(1_000)), outputTokens: 75 },
    ]);
  });
});

describe("summarize", () => {
  const turnStart = Date.parse(ts(10_000));
  const turnEnd = Date.parse(ts(20_000));

  test("sums only the requests inside the turn window", () => {
    // The read looks back before the turn started, so the previous turn's request is also parsed.
    const text = jsonl([
      claudeUser(0),
      claudeAssistant(2_000, "msg_previous", 999),
      claudeUser(11_000),
      claudeAssistant(13_000, "msg_a", 200),
      claudeUser(14_000),
      claudeAssistant(18_000, "msg_b", 300),
    ]);

    expect(summarize("claude", parseClaude(text), turnStart, turnEnd)).toEqual({
      provider: "claude",
      outputTokens: 500,
      generationMs: 6_000,
      requests: 2,
      tokensPerSecond: 83.3,
    });
  });

  test("returns null when no request falls inside the turn window", () => {
    const text = jsonl([claudeUser(0), claudeAssistant(2_000, "msg_previous", 999)]);

    expect(summarize("claude", parseClaude(text), turnStart, turnEnd)).toBeNull();
  });

  test("returns null when the log has no usable numbers", () => {
    expect(summarize("claude", [], turnStart, turnEnd)).toBeNull();
    expect(
      summarize(
        "codex",
        parseCodex(jsonl([codexSessionMeta(), codexUsage(15_000, "resp_1", 0)])),
        turnStart,
        turnEnd,
      ),
    ).toBeNull();
  });

  test("rounds tokens per second to one decimal", () => {
    const text = jsonl([claudeUser(10_000), claudeAssistant(10_900, "msg_a", 7)]);

    expect(summarize("claude", parseClaude(text), turnStart, turnEnd)).toEqual({
      provider: "claude",
      outputTokens: 7,
      generationMs: 900,
      requests: 1,
      // 7 / 900 ms = 7.777… tokens/s
      tokensPerSecond: 7.8,
    });
  });
});
