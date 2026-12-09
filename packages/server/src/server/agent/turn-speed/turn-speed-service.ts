import type pino from "pino";

import type { AgentStreamEvent, PluginTimelineItem } from "../agent-sdk-types.js";
import { parseClaude, parseCodex, summarize } from "./log-parser.js";
import {
  TURN_SPEED_PLUGIN_ID,
  TURN_SPEED_ROW_KIND,
  TURN_SPEED_ROW_VERSION,
  turnSpeedRowSchema,
  type TurnSpeedRow,
} from "./row.js";
import {
  fileSize,
  findSessionFile,
  providerKind,
  readTurnLog,
  type SessionProvider,
} from "./session-log-locator.js";

/**
 * What the service needs to know about an agent at the moment a stream event arrives. Read from
 * the live agent at the seam so no session lookup or refresh round trip is needed.
 */
export interface TurnSpeedAgentSnapshot {
  agentId: string;
  provider: string;
  cwd: string;
  sessionId: string | null;
}

interface TrackedTurn {
  startedAt: number;
  sessionId: string | null;
  file: string | null;
  offset: number;
  /** The start-of-turn log position lookup; awaited before the end-of-turn read. */
  ready: Promise<void>;
}

export interface TurnSpeedServiceOptions {
  appendTimelineItem: (agentId: string, item: PluginTimelineItem) => Promise<unknown>;
  logger: pino.Logger;
  /** Overridable so tests do not wait out the real log-flush delays. */
  readDelaysMs?: readonly number[];
}

// The session log may not be flushed yet when the turn ends; reread at these intervals.
const DEFAULT_READ_DELAYS_MS = [800, 2_500];

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("aborted"));
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new Error("aborted"));
      },
      { once: true },
    );
  });
}

// The agent can be archived or deleted while we wait for the log: the row then has nowhere to
// be shown and is dropped silently.
function isUnknownAgent(error: unknown): boolean {
  return error instanceof Error && /Unknown agent/.test(error.message);
}

export class TurnSpeedService {
  private readonly appendTimelineItem: TurnSpeedServiceOptions["appendTimelineItem"];
  private readonly logger: pino.Logger;
  private readonly readDelaysMs: readonly number[];
  private readonly turns = new Map<string, TrackedTurn>();
  private readonly pending = new Set<Promise<void>>();
  private readonly abort = new AbortController();

  constructor(options: TurnSpeedServiceOptions) {
    this.appendTimelineItem = options.appendTimelineItem;
    this.readDelaysMs = options.readDelaysMs ?? DEFAULT_READ_DELAYS_MS;
    this.logger = options.logger.child({ module: "agent", component: "turn-speed" });
  }

  /**
   * Turn boundaries are the only events that matter: a measurement starts when the turn does and
   * is taken when the turn completes. Failed and canceled turns get no row.
   */
  handleStreamEvent(agent: TurnSpeedAgentSnapshot, event: AgentStreamEvent): void {
    if (this.abort.signal.aborted) return;
    switch (event.type) {
      case "turn_started":
        this.beginTurn(agent);
        return;
      case "turn_completed":
        this.endTurn(agent, true);
        return;
      case "turn_failed":
      case "turn_canceled":
        this.turns.delete(agent.agentId);
        return;
      default:
        return;
    }
  }

  /** Waits for in-flight measurements; for tests and orderly shutdown. */
  async flush(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled(this.pending);
    }
  }

  dispose(): void {
    this.abort.abort();
    this.turns.clear();
  }

  private beginTurn(agent: TurnSpeedAgentSnapshot): void {
    const kind = providerKind(agent.provider);
    if (!kind) return;
    const turn: TrackedTurn = {
      startedAt: Date.now(),
      sessionId: agent.sessionId,
      file: null,
      offset: 0,
      ready: Promise.resolve(),
    };
    turn.ready = this.locateLog(agent, kind, turn);
    this.turns.set(agent.agentId, turn);
  }

  private async locateLog(
    agent: TurnSpeedAgentSnapshot,
    kind: SessionProvider,
    turn: TrackedTurn,
  ): Promise<void> {
    try {
      if (!turn.sessionId) return;
      turn.file = await findSessionFile(kind, turn.sessionId, agent.cwd);
      if (turn.file) turn.offset = await fileSize(turn.file);
    } catch (error) {
      this.logError("turn_started", error);
    }
  }

  private endTurn(agent: TurnSpeedAgentSnapshot, completed: boolean): void {
    const turn = this.turns.get(agent.agentId);
    this.turns.delete(agent.agentId);
    if (!turn || !completed) return;
    const kind = providerKind(agent.provider);
    if (!kind) return;
    const endedAt = Date.now();
    const task = this.measureTurn(agent, kind, turn, endedAt).catch((error: unknown) => {
      if (this.abort.signal.aborted) return;
      if (isUnknownAgent(error)) return;
      this.logError("turn_ended", error);
    });
    this.pending.add(task);
    void task.then(() => this.pending.delete(task));
  }

  private async measureTurn(
    agent: TurnSpeedAgentSnapshot,
    kind: SessionProvider,
    turn: TrackedTurn,
    endedAt: number,
  ): Promise<void> {
    await turn.ready;
    // The session id read when the turn ended wins: the provider may have opened or switched
    // sessions during the turn.
    const sessionId = agent.sessionId ?? turn.sessionId;
    if (!sessionId) return;
    // A changed session id invalidates the offset recorded at turn start, so the read falls back
    // to the whole time window.
    const sameFile = sessionId === turn.sessionId && turn.file !== null;
    const file = sameFile ? turn.file : await findSessionFile(kind, sessionId, agent.cwd);
    if (!file) return;
    const offset = sameFile ? turn.offset : null;
    for (const delay of this.readDelaysMs) {
      await sleep(delay, this.abort.signal);
      const row = measure(kind, await readTurnLog(file, offset), turn.startedAt, endedAt);
      if (!row) continue;
      const data = turnSpeedRowSchema.parse(row);
      await this.appendTimelineItem(agent.agentId, {
        type: "plugin",
        id: `turn-${turn.startedAt}`,
        pluginId: TURN_SPEED_PLUGIN_ID,
        kind: TURN_SPEED_ROW_KIND,
        version: TURN_SPEED_ROW_VERSION,
        data,
      });
      return;
    }
  }

  // Message text is never logged, only the failure.
  private logError(stage: string, error: unknown): void {
    this.logger.debug(
      { err: error instanceof Error ? error : new Error(String(error)) },
      `turn-speed ${stage} failed`,
    );
  }
}

function measure(
  kind: SessionProvider,
  text: string,
  startedAt: number,
  endedAt: number,
): TurnSpeedRow | null {
  const requests = kind === "claude" ? parseClaude(text) : parseCodex(text);
  return summarize(kind, requests, startedAt, endedAt);
}
