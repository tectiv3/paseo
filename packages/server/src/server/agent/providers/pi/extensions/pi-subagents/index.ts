import { z } from "zod";
import { extractTextFromToolResult } from "../../tool-call-mapper.js";
import { buildPiSubagentSubtitle } from "../../subagent-presentation.js";
import type { PiExtension, PiExtensionToolCall, PiExtensionToolMapping } from "../contract.js";

const Args = z
  .object({
    agent: z.string().trim().min(1).optional(),
    task: z.string().trim().min(1).optional(),
    async: z.boolean().optional(),
    action: z.unknown().optional(),
  })
  .passthrough();
const Usage = z
  .object({
    input: z.number().optional(),
    output: z.number().optional(),
    cacheRead: z.number().optional(),
    cacheWrite: z.number().optional(),
    cost: z.number().optional(),
    contextTokens: z.number().optional(),
    turns: z.number().optional(),
  })
  .passthrough();
const Row = z
  .object({
    index: z.number().int().nonnegative().optional(),
    /** The run id the extension's control service addresses; `id` on the row is the call id. */
    subagentId: z.string().trim().min(1).optional(),
    agent: z.string().trim().min(1),
    exitCode: z.number().optional(),
    success: z.boolean().optional(),
    sessionFile: z.string().trim().min(1).optional(),
    model: z.string().trim().min(1).optional(),
    usage: Usage.optional(),
  })
  .passthrough();
const Completion = z
  .object({ runId: z.string().trim().min(1), results: z.array(Row) })
  .passthrough();
const Details = z
  .object({
    mode: z.string(),
    runId: z.string().optional(),
    asyncId: z.string().optional(),
    asyncDir: z.string().trim().min(1).optional(),
    /** The transcript a background child writes; it may not exist yet when the spawn answers. */
    asyncSessionFile: z.string().trim().min(1).optional(),
    results: z.array(Row),
    completions: z.array(Completion).optional(),
  })
  .passthrough();
/**
 * The parent-facing half of a terminal notice. `text` is the notification the parent received
 * verbatim, so a row shows the same words the model saw. Absent in transcripts written before
 * the row channel existed, which then fall back to the track upsert alone.
 */
const NoticeNotification = z.object({
  shortId: z.string().trim().min(1),
  text: z.string(),
});
const TerminalNotice = z
  .object({
    agent: z.string().trim().min(1),
    notification: NoticeNotification.optional(),
  })
  .passthrough();

/**
 * One settlement block's first line: `Background subagent a4b2c11 (scout) finished.` Blocks are
 * joined by a blank line, so a header anywhere else means the text is not a pure notification.
 */
const NOTICE_HEADER = /^Background subagent (\S+) \(([^)\n]+)\) (?:finished|failed|aborted)\.$/gm;

/** One shot per settlement: a human retyping the words later finds nothing left to match. */
const MIRRORED_CLAIM_TTL_MS = 60_000;
const MIRRORED_CLAIM_MAX = 32;

/**
 * The notification is written for the model, so its tail is instructions for the model: how to
 * fetch the full result, that a repeat collect is pointless, and how to resume. A row shows the
 * report, so those go. Matched as whole blocks — the report may quote the same words.
 */
const MODEL_ONLY_BLOCKS: readonly RegExp[] = [
  /^Call subagent_collect \{ id: "[^"\n]+" \} for the full result\.$/,
  /^If you already collected this id, no action is needed\.$/,
  /^\/subagents resume \S+$/,
];

/**
 * The id the extension's control service addresses. A backgrounded run publishes it as `asyncId`;
 * a foreground run only carries it on the single result while the call is still running.
 */
function subagentRunId(details: z.infer<typeof Details>): string | undefined {
  if (details.asyncId) return details.asyncId;
  return details.results.length === 1 ? details.results[0]?.subagentId : undefined;
}

export function stripNoticeBoilerplate(text: string): string {
  return text
    .split("\n\n")
    .filter((block) => !MODEL_ONLY_BLOCKS.some((pattern) => pattern.test(block)))
    .join("\n\n")
    .trim();
}

/**
 * The short ids of every settlement block in `text`, or null when the text is not one of the
 * extension's notifications. Structural, never a substring hit: an unrelated message that merely
 * mentions a subagent has no registered id to match.
 */
function mirroredHeaders(text: string): Array<{ shortId: string; agent: string }> | null {
  const headers: Array<{ shortId: string; agent: string }> = [];
  for (const match of text.matchAll(NOTICE_HEADER)) {
    const at = match.index ?? 0;
    if (at !== 0 && !text.slice(0, at).endsWith("\n\n")) return null;
    headers.push({ shortId: match[1], agent: match[2] });
  }
  return headers.length ? headers : null;
}

/**
 * Track rows named by a notice: each run's session line follows its async directory line, and
 * earlier lines are child output. The first directory's owner keys the settlement row.
 */
function scanNoticeLines(
  lines: readonly string[],
  status: NonNullable<ReturnType<typeof noticeStatus>>,
  resolveOwner: (dir: string) => string | undefined,
  readSessions: Set<string>,
) {
  const subagents: NonNullable<PiExtensionToolMapping["subagents"]> = [];
  const childSessions: NonNullable<PiExtensionToolMapping["childSessions"]> = [];
  let owner: string | undefined;
  let firstOwner: string | undefined;
  for (const line of lines) {
    const dir = line.match(/^Retention-managed async directory: (.+)$/)?.[1];
    if (dir) {
      owner = resolveOwner(dir);
      firstOwner ??= owner;
      if (owner) subagents.push({ type: "upsert", id: owner, status });
      continue;
    }
    const file = owner ? line.match(/^Session file: (.+)$/)?.[1] : undefined;
    if (!owner || !file) continue;
    if (!readSessions.has(file)) {
      readSessions.add(file);
      childSessions.push({ id: owner, file });
    }
    owner = undefined;
  }
  return { subagents, childSessions, firstOwner };
}

/** The `subagent-notify` header; a grouped notice reports every run as completed. */
function noticeStatus(header: string) {
  if (/^Background tasks completed \(\d+\):/.test(header)) return "completed";
  const outcome = header.match(
    /^(?:Background task|Detached foreground task) (completed|failed|stopped): \*\*/,
  )?.[1];
  if (outcome === "stopped") return "canceled";
  return outcome as "completed" | "failed" | undefined;
}

export const piSubagents: PiExtension = {
  id: "pi-subagents",
  createSession: () => {
    const callsByRun = new Map<string, string>();
    const readSessions = new Set<string>();
    /**
     * Keyed by async directory: the completion notice names the run only by its async directory,
     * so the spawn call that owns it is resolved through here.
     */
    const asyncRuns = new Map<string, string>();
    /**
     * Short id → the settlement a row already shows. Consumed once by the mirrored user message,
     * so the raw bubble never repeats a row, and dropped by TTL so a human who types the same
     * sentence later is never swallowed.
     */
    const mirroredNotices = new Map<string, { agent: string; expiresAt: number }>();
    const registerMirrored = (shortId: string, agent: string) => {
      mirroredNotices.delete(shortId);
      mirroredNotices.set(shortId, { agent, expiresAt: Date.now() + MIRRORED_CLAIM_TTL_MS });
      for (const key of mirroredNotices.keys()) {
        if (mirroredNotices.size <= MIRRORED_CLAIM_MAX) break;
        mirroredNotices.delete(key);
      }
    };
    /**
     * A settlement as a row. The call id is derived from identifiers only, so live emission and
     * replay produce the same row; `owner` is the spawn call that started the run, which the track
     * upsert already uses.
     */
    const noticeRow = (
      agent: string,
      status: "completed" | "failed" | "canceled",
      notification: z.infer<typeof NoticeNotification>,
      owner?: string,
    ) => {
      const text = stripNoticeBoilerplate(notification.text);
      if (!text) return undefined;
      registerMirrored(notification.shortId, agent);
      const base = {
        type: "tool_call" as const,
        callId: `paseo-subagent-notice:${owner ?? notification.shortId}`,
        name: "agent_message",
        agentMessage: {
          event: status === "completed" ? ("finished" as const) : ("errored" as const),
          sender: { id: notification.shortId, title: agent },
          text,
        },
        // COMPAT(agentMessageToolEnvelope): older clients only read `detail`.
        detail: { type: "plain_text" as const, text, icon: "bot" as const },
      };
      return status === "completed"
        ? { ...base, status: "completed" as const, error: null }
        : { ...base, status: "failed" as const, error: text };
    };
    const rememberAsyncRun = (details: z.infer<typeof Details>, call: PiExtensionToolCall) => {
      if (details.asyncDir && call.status !== "failed") {
        asyncRuns.set(details.asyncDir, call.callId);
      }
    };
    // A background spawn returns before the child has any result, so its transcript is the only
    // source of live stats; the follower tolerates a file that is not there yet.
    const followAsyncTranscript = (details: z.infer<typeof Details>, call: PiExtensionToolCall) => {
      const file = details.asyncSessionFile;
      if (!file || call.status === "failed" || readSessions.has(file)) return [];
      readSessions.add(file);
      return [{ id: call.callId, file }];
    };
    const collectRows = (
      owner: string,
      rows: z.infer<typeof Row>[],
      description?: string,
      failed = false,
    ) => {
      const subagents: NonNullable<PiExtensionToolMapping["subagents"]> = [];
      const childSessions: NonNullable<PiExtensionToolMapping["childSessions"]> = [];
      const settled = new Set<string>();
      for (const [index, row] of rows.entries()) {
        const id = rows.length === 1 ? owner : `${owner}:${row.index ?? index}`;
        settled.add(id);
        // A finished row carries the run's totals, so it settles the subtitle the follower was
        // updating while the child ran.
        const subtitle = buildPiSubagentSubtitle({
          agent: row.agent,
          model: row.model,
          usage: row.usage,
        });
        subagents.push({
          type: "upsert",
          id,
          title: row.agent,
          description,
          toolCallId: owner,
          ...(row.subagentId ? { controlId: row.subagentId } : {}),
          ...(subtitle ? { subtitle } : {}),
          status:
            failed || row.success === false || (row.success !== true && row.exitCode !== 0)
              ? "failed"
              : "completed",
        });
        if (row.sessionFile && !readSessions.has(row.sessionFile)) {
          readSessions.add(row.sessionFile);
          childSessions.push({ id, file: row.sessionFile });
        }
      }
      // Several children re-key the run onto one row each, and the row the spawn created then
      // addresses nothing: its control id is the superseded run's, so no request can reach a run
      // through it. Drop it in the emission that creates its replacements, after them, so a client
      // that applies these events in order never holds the call with no row at all. An emission
      // that still emits `owner` — one child, or a running spawn re-upserted as a background run —
      // must not remove it, and an emission with no rows says nothing about the owner either way.
      if (rows.length > 0 && !settled.has(owner)) {
        subagents.push({ type: "remove", id: owner });
      }
      return { subagents, childSessions };
    };
    const mapWait = (call: PiExtensionToolCall) => {
      if (call.status === "running") return undefined;
      const details = Details.safeParse(
        typeof call.result === "object" ? call.result?.details : null,
      );
      if (!details.success || !details.data.completions) return undefined;
      const subagents: NonNullable<PiExtensionToolMapping["subagents"]> = [];
      const childSessions: NonNullable<PiExtensionToolMapping["childSessions"]> = [];
      for (const completion of details.data.completions) {
        const owner = callsByRun.get(completion.runId);
        if (!owner) continue;
        const mapped = collectRows(owner, completion.results);
        subagents.push(...mapped.subagents);
        childSessions.push(...mapped.childSessions);
      }
      return subagents.length ? { subagents, childSessions } : undefined;
    };
    const mapSpawn = (call: PiExtensionToolCall) => {
      const args = Args.safeParse(call.args);
      if (!args.success || args.data.action !== undefined || !args.data.agent || !args.data.task)
        return undefined;
      const detail = {
        type: "sub_agent" as const,
        subAgentType: args.data.agent,
        description: args.data.task,
        // COMPAT(subagent-log): remove after 2027-04-30.
        log: "",
      };
      // Partial results arrive while the call runs, and they already name the run: the row needs
      // the control id before settlement, because a control request addresses the run and the
      // extension has never seen this tool-call id.
      const details = Details.safeParse(
        typeof call.result === "object" ? call.result?.details : null,
      );
      const runId = details.success ? subagentRunId(details.data) : undefined;
      const base = {
        type: "upsert" as const,
        id: call.callId,
        title: args.data.agent,
        description: args.data.task,
        toolCallId: call.callId,
        ...(runId ? { controlId: runId } : {}),
      };
      if (call.status === "running")
        return { detail, subagents: [{ ...base, status: "running" as const }] };
      if (!details.success || details.data.mode === "management")
        return call.status === "failed"
          ? { detail, subagents: [{ ...base, status: "failed" as const }] }
          : { detail };
      if (details.data.runId) callsByRun.set(details.data.runId, call.callId);
      if (details.data.results.length === 0 && (details.data.asyncId || args.data.async)) {
        rememberAsyncRun(details.data, call);
        return {
          detail,
          childSessions: followAsyncTranscript(details.data, call),
          subagents: [
            {
              ...base,
              status: call.status === "failed" ? ("failed" as const) : ("running" as const),
            },
          ],
        };
      }
      if (details.data.results.length === 0 && call.status === "failed")
        return { detail, subagents: [{ ...base, status: "failed" as const }] };
      return {
        detail,
        ...collectRows(call.callId, details.data.results, args.data.task, call.status === "failed"),
      };
    };
    return {
      mapToolCall(call) {
        if (call.toolName === "bg_wait") return mapWait(call);
        if (call.toolName === "subagent") return mapSpawn(call);
        return undefined;
      },
      // The notice is the only completion Pi persists, so replay settles async runs from it.
      mapCustomMessage(message) {
        if (message.customType !== "subagent-notify") return undefined;
        const text =
          typeof message.content === "string"
            ? message.content
            : extractTextFromToolResult({ content: message.content });
        // The extension stores the structured payload beside `content`; a hand-written or older
        // entry has only the tracker text and gets the track upsert without a row.
        const notice = TerminalNotice.safeParse(message.details);
        const lines = text?.split("\n") ?? [];
        const status = noticeStatus(lines[0] ?? "");
        if (!status) return undefined;
        const { subagents, childSessions, firstOwner } = scanNoticeLines(
          lines,
          status,
          (dir) => asyncRuns.get(dir),
          readSessions,
        );
        const row =
          notice.success && notice.data.notification
            ? noticeRow(notice.data.agent, status, notice.data.notification, firstOwner)
            : undefined;
        return subagents.length || row
          ? { subagents, childSessions, ...(row ? { timeline: [row] } : {}) }
          : undefined;
      },
      // The parent's own notification returns as a user prompt; the row above already shows it.
      claimMirroredPrompt(text) {
        const headers = mirroredHeaders(text);
        if (!headers) return false;
        const now = Date.now();
        for (const [shortId, claim] of mirroredNotices) {
          if (claim.expiresAt <= now) mirroredNotices.delete(shortId);
        }
        const claimed = headers.every(
          ({ shortId, agent }) => mirroredNotices.get(shortId)?.agent === agent,
        );
        if (!claimed) return false;
        for (const { shortId } of headers) mirroredNotices.delete(shortId);
        return true;
      },
    };
  },
};
