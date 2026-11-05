import { describe, expect, test } from "vitest";
import { fileURLToPath } from "node:url";
import { appendFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiExtensionHost } from "../index.js";
import {
  parseToolArgs,
  parseToolResult,
  type PiToolResult,
  type PiTrackedToolCall,
} from "../../tool-call-mapper.js";
import { mapPiChildSession } from "../child-session.js";
import {
  buildPiSubagentSubtitle,
  PiSubagentUsageAccumulator,
} from "../../subagent-presentation.js";
import { ProviderSubagentStore } from "../../../../provider-subagents/store.js";
import { readSubagentFixture, verifySubagentFixture } from "../subagent-fixture-test.js";
import pino from "pino";
import { PiRpcAgentClient } from "../../agent.js";
import { FakePi } from "../../test-utils/fake-pi.js";
import type { AgentStreamEvent } from "../../../../agent-sdk-types.js";

function mapping(toolCall: PiTrackedToolCall, result: PiToolResult) {
  return createPiExtensionHost().mapToolCall({
    callId: "test-call",
    toolName: toolCall.toolName,
    args: toolCall.args,
    status: result ? "completed" : "running",
    result,
  });
}
function mapToolDetail(toolCall: PiTrackedToolCall, result: PiToolResult) {
  return mapping(toolCall, result)?.detail;
}

function hasChildTimeline(events: AgentStreamEvent[]) {
  return events.some(
    (event) => event.type === "provider_subagent" && event.event.type === "timeline",
  );
}

function hasCompletedChild(events: AgentStreamEvent[]) {
  return events.some(
    (event) =>
      event.type === "provider_subagent" &&
      event.event.type === "upsert" &&
      event.event.status === "completed",
  );
}

function childAssistantLine(usage: Record<string, unknown>, model = "test-model"): string {
  return `${JSON.stringify({
    type: "message",
    message: { role: "assistant", model, usage, content: [{ type: "text", text: "step" }] },
  })}\n`;
}

describe("pi subagent presentation", () => {
  test.each([
    { facts: {}, expected: undefined },
    { facts: { agent: "scout" }, expected: undefined },
    {
      facts: {
        agent: "scout",
        usage: { turns: 0, input: 0, output: 0, cost: 0, contextTokens: 0 },
      },
      expected: undefined,
    },
    { facts: { agent: "scout", usage: { turns: 1 } }, expected: "scout · 1t" },
    { facts: { model: "m", usage: { output: 5 } }, expected: "m · ↓5" },
    {
      facts: {
        agent: "scout",
        model: "anthropic/claude-x",
        usage: { turns: 3, input: 12_400, output: 900, contextTokens: 101_000, cost: 1.234 },
      },
      expected: "scout · anthropic/claude-x · 3t · ctx 101k · ↑12k ↓900 · $1.23",
    },
  ])("formats $facts", ({ facts, expected }) => {
    expect(buildPiSubagentSubtitle(facts)).toBe(expected);
  });

  test("sums assistant usage and keeps the last context reading", () => {
    const accumulator = new PiSubagentUsageAccumulator();
    accumulator.add({
      model: "m1",
      usage: {
        input: 10,
        output: 2,
        cacheRead: 100,
        cacheWrite: 5,
        totalTokens: 117,
        cost: { total: 0.5 },
      },
    });
    // An errored turn persists its usage shape with every counter at zero.
    accumulator.add({
      model: "m2",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { total: 0 },
      },
    });
    accumulator.add({
      usage: {
        input: 20,
        output: 3,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 140,
        cost: { total: 0.25 },
      },
    });
    expect(accumulator.facts()).toEqual({
      model: "m1",
      usage: {
        input: 30,
        output: 5,
        cacheRead: 100,
        cacheWrite: 5,
        cost: 0.75,
        contextTokens: 140,
        turns: 2,
      },
    });
  });

  test("emits a subtitle for a running async child only when the stats change", async () => {
    const dir = await mkdtemp(join(tmpdir(), "paseo-pi-subtitle-"));
    const file = join(dir, "child.jsonl");
    const subtitles: string[] = [];
    let timelines = 0;
    const host = createPiExtensionHost();
    try {
      host.follow((event) => {
        if (event.type !== "provider_subagent") return;
        if (event.event.type === "timeline") timelines += 1;
        else if (event.event.type === "upsert" && event.event.subtitle) {
          subtitles.push(event.event.subtitle);
        }
      });
      host.mapToolCall({
        callId: "call-1",
        toolName: "subagent",
        args: { agent: "scout", task: "Inspect", async: true },
        status: "completed",
        result: {
          details: { mode: "single", runId: "run-1", asyncId: "run-1", asyncDir: dir, results: [] },
        },
      });
      await writeFile(
        file,
        childAssistantLine({ input: 1000, output: 10, totalTokens: 1010, cost: { total: 0.25 } }),
      );
      await writeFile(
        join(dir, "status.json"),
        JSON.stringify({
          state: "running",
          steps: [{ agent: "scout", status: "running", sessionFile: file }],
        }),
      );
      await expect
        .poll(() => subtitles)
        .toEqual(["scout · test-model · 1t · ctx 1.0k · ↑1.0k ↓10 · $0.25"]);

      // A line without usage must not restate the same subtitle.
      await appendFile(
        file,
        `${JSON.stringify({ type: "message", message: { role: "user", content: "more" } })}\n`,
      );
      await expect.poll(() => timelines).toBeGreaterThanOrEqual(2);
      expect(subtitles).toHaveLength(1);

      await appendFile(
        file,
        childAssistantLine({ input: 500, output: 5, totalTokens: 600, cost: { total: 0.5 } }),
      );
      await expect
        .poll(() => subtitles)
        .toEqual([
          "scout · test-model · 1t · ctx 1.0k · ↑1.0k ↓10 · $0.25",
          "scout · test-model · 2t · ctx 600 · ↑1.5k ↓15 · $0.75",
        ]);
    } finally {
      host.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a subtitle-only upsert keeps the stored title and status", () => {
    const store = new ProviderSubagentStore();
    store.apply("parent", "pi", {
      type: "upsert",
      id: "child",
      title: "scout",
      description: "Inspect",
      status: "running",
    });
    store.apply("parent", "pi", {
      type: "upsert",
      id: "child",
      subtitle: "scout · test-model · 1t",
    });
    expect(store.get("parent", "child")).toMatchObject({
      title: "scout",
      description: "Inspect",
      status: "running",
      subtitle: "scout · test-model · 1t",
    });
  });
});

describe("pi-subagents adapter", () => {
  test("follows async status and transcript without bg_wait", async () => {
    const dir = await mkdtemp(join(tmpdir(), "paseo-pi-async-"));
    const file = join(dir, "child.jsonl");
    const received: AgentStreamEvent[] = [];
    const host = createPiExtensionHost();
    try {
      host.follow((event) => received.push(event));
      host.mapToolCall({
        callId: "call-1",
        toolName: "subagent",
        args: { agent: "scout", task: "Inspect", async: true },
        status: "completed",
        result: {
          details: { mode: "single", runId: "run-1", asyncId: "run-1", asyncDir: dir, results: [] },
        },
      });
      await writeFile(
        file,
        '{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"BEGIN"}]}}\n',
      );
      await writeFile(
        join(dir, "status.json"),
        JSON.stringify({
          state: "running",
          steps: [{ agent: "scout", status: "running", sessionFile: file }],
        }),
      );
      await expect.poll(() => hasChildTimeline(received)).toBe(true);
      await writeFile(
        join(dir, "status.json"),
        JSON.stringify({
          state: "complete",
          steps: [{ agent: "scout", status: "complete", sessionFile: file }],
        }),
      );
      await expect.poll(() => hasCompletedChild(received)).toBe(true);
    } finally {
      host.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
  test("settles an async run and reads its transcript from the completion notice on replay", async () => {
    const dir = await mkdtemp(join(tmpdir(), "paseo-pi-async-"));
    const file = join(dir, "child.jsonl");
    try {
      await writeFile(
        file,
        '{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"DONE"}]}}\n',
      );
      const host = createPiExtensionHost();
      host.mapToolCall({
        callId: "call-1",
        toolName: "subagent",
        args: { agent: "scout", task: "Inspect", async: true },
        status: "completed",
        result: {
          details: { mode: "single", runId: "run-1", asyncId: "run-1", asyncDir: dir, results: [] },
        },
      });
      const notice = host.mapCustomMessage({
        role: "custom",
        customType: "subagent-notify",
        content: [
          "Background task completed: **scout**",
          "",
          "Session file: /tmp/not-the-session-line.jsonl",
          "",
          `Retention-managed async directory: ${dir}`,
          "",
          `Session file: ${file}`,
        ].join("\n"),
      });
      expect(notice?.subagents).toEqual([{ type: "upsert", id: "call-1", status: "completed" }]);
      expect(hasChildTimeline(await notice!.hydration)).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  test("maps completed subagent calls with task input to sub-agent detail", () => {
    const toolCall = parseToolArgs("subagent", {
      agent: "reviewer",
      task: "Review the Pi mapper change",
    });
    const result = parseToolResult({
      content: [{ type: "text", text: "The mapper change preserves provider status." }],
    });

    expect(mapToolDetail(toolCall, result)).toEqual({
      type: "sub_agent",
      subAgentType: "reviewer",
      description: "Review the Pi mapper change",
      log: "",
    });
  });

  test("maps the captured foreground run and child Pi timeline live and on replay", async () => {
    const raw = readSubagentFixture(new URL("./fixtures/foreground.json", import.meta.url));
    const result = raw.events.find(
      (event) =>
        event.type === "tool_execution_end" &&
        event.toolName === "subagent" &&
        event.result &&
        typeof event.result === "object" &&
        "details" in event.result &&
        Array.isArray(event.result.details?.results) &&
        event.result.details.results.length > 0,
    );
    if (!result || result.type !== "tool_execution_end")
      throw new Error("Missing captured child session");
    const original = (result.result as { details: { results: Array<{ sessionFile: string }> } })
      .details.results[0].sessionFile;
    const fixture = readSubagentFixture(new URL("./fixtures/foreground.json", import.meta.url), {
      from: original,
      to: fileURLToPath(new URL("./fixtures/child-session.jsonl", import.meta.url)),
    });
    const events = await verifySubagentFixture(fixture);
    expect(
      events
        .filter((event) => event.event.type === "upsert")
        .map((event) => (event.event.type === "upsert" ? event.event.status : null)),
    ).toContain("completed");
    expect(events.filter((event) => event.event.type === "timeline").length).toBeGreaterThan(0);
  });

  test("settles captured async runs from the completion notice live and on replay", async () => {
    const fixture = readSubagentFixture(new URL("./fixtures/background.json", import.meta.url));
    const events = await verifySubagentFixture(fixture);
    expect(events.findLast((event) => event.event.type === "upsert")?.event).toEqual(
      expect.objectContaining({ status: "completed" }),
    );
  });

  test("maps bg_wait completion to the original async child", async () => {
    const raw = readSubagentFixture(new URL("./fixtures/wait.json", import.meta.url));
    const wait = raw.events.find(
      (event) => event.type === "tool_execution_end" && event.toolName === "bg_wait",
    );
    if (!wait || wait.type !== "tool_execution_end")
      throw new Error("Missing captured bg_wait result");
    const original = (
      wait.result as {
        details: { completions: Array<{ results: Array<{ sessionFile: string }> }> };
      }
    ).details.completions[0].results[0].sessionFile;
    const fixture = readSubagentFixture(new URL("./fixtures/wait.json", import.meta.url), {
      from: original,
      to: fileURLToPath(new URL("./fixtures/child-session.jsonl", import.meta.url)),
    });
    const events = await verifySubagentFixture(fixture);
    const upserts = events
      .filter((event) => event.event.type === "upsert")
      .map((event) => (event.event.type === "upsert" ? event.event : null));
    // bg_wait settles the child; the later completion notice repeats it.
    expect(upserts.map((event) => event?.status)).toEqual([
      "running",
      "running",
      "completed",
      "completed",
    ]);
    expect(new Set(upserts.map((event) => event?.id)).size).toBe(1);
    expect(events.filter((event) => event.event.type === "timeline").length).toBeGreaterThan(0);
  });

  test("missing child file produces no timeline", async () => {
    expect(await mapPiChildSession("child", "/does-not-exist/pi-child.jsonl")).toEqual([]);
  });

  test("does not emit child timeline after session close", async () => {
    const raw = readSubagentFixture(new URL("./fixtures/foreground.json", import.meta.url));
    const completion = raw.events.find(
      (event) => event.type === "tool_execution_end" && event.toolName === "subagent",
    );
    if (!completion || completion.type !== "tool_execution_end") throw new Error("No completion");
    const original = (completion.result as { details: { results: Array<{ sessionFile: string }> } })
      .details.results[0].sessionFile;
    const fixture = readSubagentFixture(new URL("./fixtures/foreground.json", import.meta.url), {
      from: original,
      to: fileURLToPath(new URL("./fixtures/child-session.jsonl", import.meta.url)),
    });
    const pi = new FakePi();
    const client = new PiRpcAgentClient({ logger: pino({ level: "silent" }), runtime: pi });
    const session = await client.createSession({
      provider: "pi",
      cwd: "/tmp/paseo-pi-child-close",
    });
    const events: AgentStreamEvent[] = [];
    session.subscribe((event) => events.push(event));
    await session.startTurn("Delegate work");
    for (const event of fixture.events) pi.latestSession().emit(event);
    await session.close();
    expect(
      events.some((event) => event.type === "provider_subagent" && event.event.type === "upsert"),
    ).toBe(true);
    expect(
      events.some((event) => event.type === "provider_subagent" && event.event.type === "timeline"),
    ).toBe(false);
  });

  test("a failed spawn without result rows finishes its descriptor", () => {
    const host = createPiExtensionHost();
    const args = { agent: "scout", task: "Inspect" };
    host.mapToolCall({
      callId: "failed",
      toolName: "subagent",
      args,
      status: "running",
      result: null,
    });
    expect(
      host.mapToolCall({
        callId: "failed",
        toolName: "subagent",
        args,
        status: "failed",
        result: { content: [{ type: "text", text: "spawn failed" }] },
      })?.subagents,
    ).toEqual([
      {
        type: "upsert",
        id: "failed",
        title: "scout",
        description: "Inspect",
        toolCallId: "failed",
        status: "failed",
      },
    ]);
  });
});
