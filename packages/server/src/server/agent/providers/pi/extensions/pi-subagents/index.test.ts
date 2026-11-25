import { describe, expect, test, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPiExtensionHost } from "../index.js";
import { stripNoticeBoilerplate } from "./index.js";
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
  test("carries the provider run id as the control id, not the tool-call id", () => {
    const host = createPiExtensionHost();
    const spawn = (status: "running" | "completed", result: PiToolResult) =>
      host.mapToolCall({
        callId: "call-1",
        toolName: "subagent",
        args: { agent: "scout", task: "Inspect", async: true },
        status,
        result,
      })?.subagents;

    // A background spawn answers before the run ends, and `asyncId` is the run's id.
    expect(
      spawn("completed", {
        details: { mode: "single", asyncId: "run-1", asyncDir: "/tmp/x", results: [] },
      }),
    ).toEqual([expect.objectContaining({ id: "call-1", controlId: "run-1" })]);

    // A foreground run only names its id in the partial result while it is still running.
    expect(
      spawn("running", {
        details: { mode: "single", results: [{ agent: "scout", subagentId: "run-2" }] },
      }),
    ).toEqual([expect.objectContaining({ id: "call-1", controlId: "run-2", status: "running" })]);

    // Nothing names the run: no control id is invented from the tool-call id.
    const unaddressable = spawn("completed", {
      details: { mode: "single", results: [{ agent: "scout" }] },
    });
    expect(unaddressable?.[0]).not.toHaveProperty("controlId");
  });

  test("follows the background child's transcript from the spawn answer", () => {
    const host = createPiExtensionHost();
    const spawn = (callId: string) =>
      host.mapToolCall({
        callId,
        toolName: "subagent",
        args: { agent: "scout", task: "Inspect", async: true },
        status: "completed",
        result: {
          details: {
            mode: "single",
            asyncId: "run-1",
            asyncDir: "/tmp/x.async",
            asyncSessionFile: "/tmp/x.async/transcript.jsonl",
            results: [],
          },
        },
      });
    expect(spawn("call-1")?.childSessions).toEqual([
      { id: "call-1", file: "/tmp/x.async/transcript.jsonl" },
    ]);
    // The same transcript is never followed under a second row.
    expect(spawn("call-2")?.childSessions ?? []).toEqual([]);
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

  test("a multi-child settle drops the row it re-keys and leaves the children", () => {
    const host = createPiExtensionHost();
    const args = { agent: "scout", task: "Fan out" };
    // The spawn row exists before the settle, so the removal has something to drop.
    host.mapToolCall({
      callId: "call-1",
      toolName: "subagent",
      args,
      status: "running",
      result: null,
    });
    const settled = host.mapToolCall({
      callId: "call-1",
      toolName: "subagent",
      args,
      status: "completed",
      result: {
        details: {
          mode: "parallel",
          runId: "run-1",
          results: [
            { index: 0, agent: "scout", subagentId: "run-a", success: true },
            { index: 1, agent: "reviewer", subagentId: "run-b", success: true },
          ],
        },
      },
    })?.subagents;
    expect(settled).toEqual([
      {
        type: "upsert",
        id: "call-1:0",
        title: "scout",
        description: "Fan out",
        toolCallId: "call-1",
        controlId: "run-a",
        status: "completed",
      },
      {
        type: "upsert",
        id: "call-1:1",
        title: "reviewer",
        description: "Fan out",
        toolCallId: "call-1",
        controlId: "run-b",
        status: "completed",
      },
      { type: "remove", id: "call-1" },
    ]);

    const store = new ProviderSubagentStore();
    for (const event of settled ?? []) store.apply("parent", "pi", event);
    expect(store.get("parent", "call-1")).toBeNull();
    expect(store.list("parent").map((row) => row.id)).toEqual(["call-1:0", "call-1:1"]);
  });

  test("a bg_wait fan-out drops the spawn row holding the run's control id", () => {
    const host = createPiExtensionHost();
    const spawned = host.mapToolCall({
      callId: "call-1",
      toolName: "subagent",
      args: { agent: "scout", task: "Inspect", async: true },
      status: "completed",
      result: {
        details: {
          mode: "single",
          runId: "run-1",
          asyncId: "run-1",
          asyncDir: "/tmp/x",
          results: [],
        },
      },
    })?.subagents;
    const waited = host.mapToolCall({
      callId: "wait-1",
      toolName: "bg_wait",
      args: {},
      status: "completed",
      result: {
        details: {
          mode: "management",
          results: [],
          completions: [
            {
              runId: "run-1",
              results: [
                { index: 0, agent: "scout", success: true },
                { index: 1, agent: "reviewer", success: true },
              ],
            },
          ],
        },
      },
    })?.subagents;
    expect(waited).toEqual([
      expect.objectContaining({ type: "upsert", id: "call-1:0" }),
      expect.objectContaining({ type: "upsert", id: "call-1:1" }),
      { type: "remove", id: "call-1" },
    ]);

    const store = new ProviderSubagentStore();
    for (const event of spawned ?? []) store.apply("parent", "pi", event);
    expect(store.get("parent", "call-1")?.controlId).toBe("run-1");
    for (const event of waited ?? []) store.apply("parent", "pi", event);
    expect(store.get("parent", "call-1")).toBeNull();
  });

  test("a one-child settle keeps the spawn row and removes nothing", () => {
    const host = createPiExtensionHost();
    const args = { agent: "scout", task: "Inspect" };
    host.mapToolCall({
      callId: "call-1",
      toolName: "subagent",
      args,
      status: "running",
      result: null,
    });
    const settled = host.mapToolCall({
      callId: "call-1",
      toolName: "subagent",
      args,
      status: "completed",
      result: {
        details: {
          mode: "single",
          runId: "run-1",
          results: [{ agent: "scout", subagentId: "run-a", success: true }],
        },
      },
    })?.subagents;
    expect(settled).toEqual([
      {
        type: "upsert",
        id: "call-1",
        title: "scout",
        description: "Inspect",
        toolCallId: "call-1",
        controlId: "run-a",
        status: "completed",
      },
    ]);
    expect(settled?.some((event) => event.type === "remove")).toBe(false);
  });

  test("a foreground spawn converted to a background run keeps its row", () => {
    const host = createPiExtensionHost();
    const args = { agent: "scout", task: "Inspect" };
    host.mapToolCall({
      callId: "call-1",
      toolName: "subagent",
      args,
      status: "running",
      result: null,
    });
    const backgrounded = host.mapToolCall({
      callId: "call-1",
      toolName: "subagent",
      args,
      status: "completed",
      result: {
        details: {
          mode: "single",
          runId: "run-1",
          asyncId: "run-1",
          asyncDir: "/tmp/x",
          results: [],
        },
      },
    })?.subagents;
    // Same id on both emissions: removing it would drop a row the run is still publishing to.
    expect(backgrounded).toEqual([
      {
        type: "upsert",
        id: "call-1",
        title: "scout",
        description: "Inspect",
        toolCallId: "call-1",
        controlId: "run-1",
        status: "running",
      },
    ]);
  });

  test("replays a multi-child settle with the same removal as live", async () => {
    const args = { agent: "scout", task: "Fan out" };
    const details = {
      mode: "parallel",
      runId: "run-1",
      results: [
        { index: 0, agent: "scout", subagentId: "run-a", success: true },
        { index: 1, agent: "reviewer", subagentId: "run-b", success: true },
      ],
    };
    const events = await verifySubagentFixture({
      provenance: {
        package: "pi-subagents",
        version: "synthetic",
        sourceCommit: "synthetic",
        piVersion: "synthetic",
        captureDate: "synthetic",
      },
      events: [
        { type: "tool_execution_start", toolCallId: "call-1", toolName: "subagent", args },
        {
          type: "tool_execution_end",
          toolCallId: "call-1",
          toolName: "subagent",
          result: { content: [{ type: "text", text: "2/2 succeeded" }], details },
        },
      ],
      messages: [
        {
          role: "assistant",
          content: [{ type: "toolCall", id: "call-1", name: "subagent", arguments: args }],
        },
        {
          role: "toolResult",
          toolCallId: "call-1",
          toolName: "subagent",
          content: [{ type: "text", text: "2/2 succeeded" }],
          details,
        },
      ],
    });
    expect(events.map((event) => event.event)).toEqual([
      {
        type: "upsert",
        id: "call-1",
        title: "scout",
        description: "Fan out",
        toolCallId: "call-1",
        status: "running",
      },
      {
        type: "upsert",
        id: "call-1:0",
        title: "scout",
        description: "Fan out",
        toolCallId: "call-1",
        controlId: "run-a",
        status: "completed",
      },
      {
        type: "upsert",
        id: "call-1:1",
        title: "reviewer",
        description: "Fan out",
        toolCallId: "call-1",
        controlId: "run-b",
        status: "completed",
      },
      { type: "remove", id: "call-1" },
    ]);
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

  const NOTICE_DIR = "/tmp/pi-async-runs/8d0e6a4b2c11";
  const SHORT_ID = "8d0e6a4b2c11";
  const REPORT = "## Findings\n\nNo callers left.";
  const USAGE = "2 turns ↑1.2k ↓340 $0.1234 model-x";
  const NOTICE_TEXT = [
    `Background subagent ${SHORT_ID} (scout) finished.`,
    REPORT,
    USAGE,
    `Call subagent_collect { id: "${SHORT_ID}" } for the full result.`,
    "If you already collected this id, no action is needed.",
  ].join("\n\n");
  /** What the row shows: status line, report and usage, without the model's call to action. */
  const BODY = [`Background subagent ${SHORT_ID} (scout) finished.`, REPORT, USAGE].join("\n\n");

  function noticeMessage(notification?: { shortId: string; text: string }) {
    return {
      role: "custom" as const,
      customType: "subagent-notify",
      content: `Background task completed: **scout**\n\nRetention-managed async directory: ${NOTICE_DIR}`,
      display: false,
      details: {
        agent: "scout",
        status: "succeeded",
        asyncToken: NOTICE_DIR,
        content: "Background task completed: **scout**",
        ...(notification ? { notification } : {}),
      },
    };
  }

  /** The spawn call that owns the run, so a row keys on the call rather than the short id. */
  function hostWithAsyncRun() {
    const host = createPiExtensionHost();
    host.mapToolCall({
      callId: "call-1",
      toolName: "subagent",
      args: { agent: "scout", task: "Inspect", async: true },
      status: "completed",
      result: {
        details: {
          mode: "single",
          runId: "run-1",
          asyncId: "run-1",
          asyncDir: NOTICE_DIR,
          results: [],
        },
      },
    });
    return host;
  }

  test("a terminal notice becomes one agent_message row and claims its mirrored prompt", () => {
    const host = hostWithAsyncRun();
    const mapped = host.mapCustomMessage(noticeMessage({ shortId: SHORT_ID, text: NOTICE_TEXT }));
    expect(mapped?.subagents).toEqual([{ type: "upsert", id: "call-1", status: "completed" }]);
    const rows = (mapped?.events ?? []).flatMap((event) =>
      event.type === "timeline" ? [event.item] : [],
    );
    expect(rows).toEqual([
      {
        type: "tool_call",
        callId: `paseo-subagent-notice:call-1`,
        name: "agent_message",
        status: "completed",
        error: null,
        agentMessage: {
          event: "finished",
          sender: { id: SHORT_ID, title: "scout" },
          text: BODY,
        },
        detail: { type: "plain_text", text: BODY, icon: "bot" },
      },
    ]);
    expect(rows).toHaveLength(1);
    // The hint lines are for the model; the row keeps status, report and usage.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agentMessage: { text: BODY } });
    expect(JSON.stringify(rows)).not.toContain("subagent_collect");
    // One-shot: the mirrored steer prompt is the first and only consumer.
    expect(host.claimMirroredPrompt(NOTICE_TEXT)).toBe(true);
    expect(host.claimMirroredPrompt(NOTICE_TEXT)).toBe(false);
  });

  test("a human prompt is never claimed, even when it quotes the notice words", () => {
    const host = hostWithAsyncRun();
    host.mapCustomMessage(noticeMessage({ shortId: SHORT_ID, text: NOTICE_TEXT }));
    expect(host.claimMirroredPrompt("please check the subagent output")).toBe(false);
    expect(host.claimMirroredPrompt(`See this: ${NOTICE_TEXT}`)).toBe(false);
    expect(host.claimMirroredPrompt(`Background subagent ${SHORT_ID} (scout) finished.`)).toBe(
      true,
    );
    // The single claim is spent: retyping the same sentence is a real message.
    expect(host.claimMirroredPrompt(`Background subagent ${SHORT_ID} (scout) finished.`)).toBe(
      false,
    );
  });

  test("a claim older than its TTL does not suppress", () => {
    vi.useFakeTimers();
    try {
      const host = hostWithAsyncRun();
      host.mapCustomMessage(noticeMessage({ shortId: SHORT_ID, text: NOTICE_TEXT }));
      vi.advanceTimersByTime(61_000);
      expect(host.claimMirroredPrompt(NOTICE_TEXT)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a notice without the structured payload keeps today's track upsert only", () => {
    const host = hostWithAsyncRun();
    const mapped = host.mapCustomMessage(noticeMessage());
    expect(mapped?.subagents).toEqual([{ type: "upsert", id: "call-1", status: "completed" }]);
    expect(mapped?.timeline).toBeUndefined();
    expect(host.claimMirroredPrompt(NOTICE_TEXT)).toBe(false);
  });

  test("stripping keeps report prose that quotes a hint line and drops the hint blocks", () => {
    const text = [
      "Status.",
      `The report quotes "If you already collected this id, no action is needed." in a sentence.`,
      "If you already collected this id, no action is needed.",
      "/subagents resume 8d0e6a4b2c11",
    ].join("\n\n");
    expect(stripNoticeBoilerplate(text)).toBe(
      [
        "Status.",
        'The report quotes "If you already collected this id, no action is needed." in a sentence.',
      ].join("\n\n"),
    );
  });
});
