import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { AgentStreamEvent, PluginTimelineItem } from "../agent-sdk-types.js";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import { TurnSpeedService, type TurnSpeedAgentSnapshot } from "./turn-speed-service.js";

const SESSION_ID = "11111111-2222-3333-4444-555555555555";
// The row id carries the turn's start time and the window filters by clock, so the test pins the
// clock instead of racing it.
const NOW = Date.parse("2026-01-01T12:00:00.000Z");

function claudeLine(type: "user" | "assistant", at: number, body: Record<string, unknown>): string {
  return `${JSON.stringify({ type, timestamp: new Date(at).toISOString(), isSidechain: false, ...body })}\n`;
}

function claudeUserLine(at: number): string {
  return claudeLine("user", at, { message: { role: "user", content: "go" } });
}

function claudeAssistantLine(at: number, messageId: string, outputTokens: number): string {
  return claudeLine("assistant", at, {
    message: {
      id: messageId,
      type: "message",
      role: "assistant",
      model: "claude-opus-4-1-20250805",
      usage: { input_tokens: 12, output_tokens: outputTokens },
    },
  });
}

interface Harness {
  service: TurnSpeedService;
  appended: { agentId: string; item: PluginTimelineItem }[];
  agent: TurnSpeedAgentSnapshot;
  flush: () => Promise<void>;
}

describe("TurnSpeedService", () => {
  let home: string;
  let projectDir: string;
  let sessionFile: string;
  let previousClaudeConfigDir: string | undefined;
  let nowSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    nowSpy = vi.spyOn(Date, "now").mockReturnValue(NOW);
    home = await mkdtemp(join(tmpdir(), "turn-speed-service-"));
    previousClaudeConfigDir = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = home;
    projectDir = join(home, "projects", "-Users-me-project");
    await mkdir(projectDir, { recursive: true });
    sessionFile = join(projectDir, `${SESSION_ID}.jsonl`);
  });

  afterEach(async () => {
    nowSpy.mockRestore();
    if (previousClaudeConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previousClaudeConfigDir;
    await rm(home, { recursive: true, force: true });
  });

  function createHarness(sessionId: string | null = SESSION_ID): Harness {
    const appended: { agentId: string; item: PluginTimelineItem }[] = [];
    const service = new TurnSpeedService({
      appendTimelineItem: async (agentId, item) => {
        appended.push({ agentId, item });
        return { seq: 1, epoch: "epoch" };
      },
      logger: createTestLogger(),
      readDelaysMs: [0],
    });
    return {
      service,
      appended,
      agent: {
        agentId: "agent-1",
        provider: "claude",
        cwd: "/Users/me/project",
        sessionId,
      },
      flush: () => service.flush(),
    };
  }

  function turnEvent(
    type: "turn_started" | "turn_completed" | "turn_failed" | "turn_canceled",
  ): AgentStreamEvent {
    if (type === "turn_started") return { type, provider: "claude" };
    if (type === "turn_completed") return { type, provider: "claude" };
    if (type === "turn_failed") return { type, provider: "claude", error: "boom" };
    return { type, provider: "claude", reason: "user" };
  }

  test("appends one turn-speed row for a completed turn", async () => {
    // The log already holds the previous turn, so the read window starts before this turn did.
    await writeFile(
      sessionFile,
      claudeUserLine(NOW - 30_000) + claudeAssistantLine(NOW - 20_000, "msg_previous", 999),
      "utf8",
    );

    const harness = createHarness();
    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_started"));

    await appendFile(
      sessionFile,
      // Two requests in this turn: the first reply id spans two rows, as a real reply does.
      claudeUserLine(NOW) +
        claudeAssistantLine(NOW + 2_000, "msg_a", 200) +
        claudeAssistantLine(NOW + 2_000, "msg_a", 200) +
        claudeUserLine(NOW + 2_500) +
        claudeAssistantLine(NOW + 6_500, "msg_b", 300),
      "utf8",
    );

    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_completed"));
    await harness.flush();

    expect(harness.appended).toEqual([
      {
        agentId: "agent-1",
        item: {
          type: "plugin",
          id: `turn-${NOW}`,
          pluginId: "turn-speed",
          kind: "turn-speed",
          version: 1,
          data: {
            provider: "claude",
            outputTokens: 500,
            generationMs: 6_000,
            requests: 2,
            // 500 tokens / 6 s
            tokensPerSecond: 83.3,
          },
        },
      },
    ]);
  });

  test("finds the session log from the session id reported when the turn ends", async () => {
    await writeFile(sessionFile, "", "utf8");
    // A brand-new session has no persisted session id when the turn starts.
    const harness = createHarness(null);
    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_started"));
    await appendFile(
      sessionFile,
      claudeUserLine(NOW) + claudeAssistantLine(NOW + 1_000, "msg_a", 100),
      "utf8",
    );
    harness.agent = { ...harness.agent, sessionId: SESSION_ID };

    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_completed"));
    await harness.flush();

    expect(harness.appended).toHaveLength(1);
    expect(harness.appended[0]?.item.data).toEqual({
      provider: "claude",
      outputTokens: 100,
      generationMs: 1_000,
      requests: 1,
      tokensPerSecond: 100,
    });
  });

  test("emits nothing for a failed or canceled turn", async () => {
    const harness = createHarness();
    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_started"));
    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_failed"));
    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_started"));
    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_canceled"));
    await harness.flush();

    expect(harness.appended).toEqual([]);
  });

  test("emits nothing when the log holds no request inside the turn", async () => {
    await writeFile(sessionFile, claudeUserLine(NOW - 60_000), "utf8");
    const harness = createHarness();
    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_started"));
    harness.service.handleStreamEvent(harness.agent, turnEvent("turn_completed"));
    await harness.flush();

    expect(harness.appended).toEqual([]);
  });

  test("emits nothing for a provider whose session log it cannot read", async () => {
    const harness = createHarness();
    const agent = { ...harness.agent, provider: "opencode" };
    harness.service.handleStreamEvent(agent, {
      type: "turn_started",
      provider: "opencode",
    });
    harness.service.handleStreamEvent(agent, { type: "turn_completed", provider: "opencode" });
    await harness.flush();

    expect(harness.appended).toEqual([]);
  });

  test("stops waiting for the log once disposed", async () => {
    const appended: { agentId: string; item: PluginTimelineItem }[] = [];
    const service = new TurnSpeedService({
      appendTimelineItem: async (agentId, item) => {
        appended.push({ agentId, item });
      },
      logger: createTestLogger(),
      readDelaysMs: [60_000],
    });
    const agent: TurnSpeedAgentSnapshot = {
      agentId: "agent-1",
      provider: "claude",
      cwd: "/Users/me/project",
      sessionId: SESSION_ID,
    };
    service.handleStreamEvent(agent, { type: "turn_started", provider: "claude" });
    service.handleStreamEvent(agent, { type: "turn_completed", provider: "claude" });

    service.dispose();
    await service.flush();

    expect(appended).toEqual([]);
  });
});
