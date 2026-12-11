import { isTurnBoundary, isTurnTrigger } from "../turn-membership";
import {
  getStreamItemMessageId,
  getAssistantReply,
  type StreamItem,
  type ThoughtItem,
  type TimelinePosition,
  type ToolCallItem,
  type TurnSummaryItem,
} from "@/types/stream";
import { summarizeToolCalls, type OverviewSummary } from "@/tool-calls/detail-level/overview/model";

export interface TurnCollapse {
  tail: StreamItem[];
  /** Rows of expanded turns, which render inside the turn's indent rail. */
  nestedItemIds: ReadonlySet<string>;
  /** The host of the turn a folded message belongs to, for surfaces that must reveal it. */
  hostIdByFoldedMessageId: ReadonlyMap<string, string>;
  /** Mounted rows replaced by a closed turn's host, for preserving the reading position. */
  hostIdByHiddenRowId: ReadonlyMap<string, string>;
  /**
   * The summary rows by host. A mounted row renders again only when its item changes, so a fold
   * keeps the previous row object for a turn whose work and open state are unchanged.
   */
  summaryRowsByHostId: ReadonlyMap<string, TurnSummaryItem>;
}

export interface CollapseTurnsInput {
  tail: StreamItem[];
  /** The latest turn is still producing output, so it stays unfolded. */
  isLatestTurnOpen: boolean;
  expandedHostIds: ReadonlySet<string>;
  /** The calls a tool-call group row stands for; undefined for a single call. */
  getGroupedCalls: (itemId: string) => readonly (ToolCallItem | ThoughtItem)[] | undefined;
  /** The previous fold of the same history, whose unchanged summary rows are reused. */
  previousSummaryRowsByHostId: ReadonlyMap<string, TurnSummaryItem>;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();
const EMPTY_ROWS: ReadonlyMap<string, TurnSummaryItem> = new Map();
const EMPTY_HOSTS: ReadonlyMap<string, string> = new Map();

function summarizeTurn(
  items: readonly StreamItem[],
  getGroupedCalls: CollapseTurnsInput["getGroupedCalls"],
): OverviewSummary {
  const calls: (ToolCallItem | ThoughtItem)[] = [];
  const countedSources = new Set<string>();
  for (const item of items) {
    const source = item.kind === "plugin" ? item.source : item;
    if (!source || (source.kind !== "tool_call" && source.kind !== "thought")) continue;
    if (isTurnTrigger(source) || countedSources.has(source.id)) continue;
    // One source tool call can render as several plugin cards.
    countedSources.add(source.id);
    calls.push(...(getGroupedCalls(source.id) ?? [source]));
  }
  return summarizeToolCalls(calls);
}

function hasWork(tools: OverviewSummary): boolean {
  const { paseoActions, thoughtCount: _thoughtCount, ...counts } = tools;
  return Object.keys(paseoActions).length > 0 || Object.values(counts).some((count) => count > 0);
}

function hasSameWork(a: OverviewSummary, b: OverviewSummary): boolean {
  const { paseoActions: actionsA, ...countsA } = a;
  const { paseoActions: actionsB, ...countsB } = b;
  return hasSameCounts(countsA, countsB) && hasSameCounts(actionsA, actionsB);
}

function hasSamePosition(a: TimelinePosition | undefined, b: TimelinePosition | undefined) {
  return a === b || (a !== undefined && b !== undefined && a.epoch === b.epoch && a.seq === b.seq);
}

function hasSameCounts(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

function summaryRow(
  host: StreamItem,
  expanded: boolean,
  tools: OverviewSummary,
  previous: TurnSummaryItem | undefined,
): TurnSummaryItem {
  if (
    previous &&
    previous.expanded === expanded &&
    hasSameWork(previous.tools, tools) &&
    hasSamePosition(previous.timelineCursor, host.timelineCursor)
  ) {
    return previous;
  }
  return {
    kind: "turn_summary",
    id: `turn-summary:${host.id}`,
    // The row stands at its host's place in the timeline, so the reading position over it
    // still resolves to the turn's prompt.
    ...(host.timelineCursor !== undefined ? { timelineCursor: host.timelineCursor } : {}),
    ...(host.turnId !== undefined ? { turnId: host.turnId } : {}),
    timestamp: host.timestamp,
    hostId: host.id,
    expanded,
    tools,
  };
}

function staysVisibleWhenCollapsed(item: StreamItem): boolean {
  return isTurnTrigger(item) || item.kind === "compaction" || item.kind === "provider_switch";
}

interface ReplyBatch {
  first: number;
  last: number;
}

/**
 * The first assistant reply in [start, end), with every card a transformer split it into. A reply
 * is found through `getAssistantReply` so a plugin-rendered one is a reply too, and the batch is
 * matched by message id so a reply rendered as several cards is never cut.
 */
function findReplyBatch(tail: StreamItem[], start: number, end: number): ReplyBatch | null {
  let first = start;
  while (first < end && !getAssistantReply(tail[first]!)) first += 1;
  if (first === end) return null;
  const messageId = getStreamItemMessageId(tail[first]!);
  let last = first + 1;
  while (last < end) {
    const item = tail[last]!;
    if (!getAssistantReply(item) || getStreamItemMessageId(item) !== messageId) break;
    last += 1;
  }
  return { first, last };
}

/**
 * Folds each answered turn at every reply. A reply always stays in the chat, and the work between
 * two replies collapses under a summary row of its own, so a turn that worked, replied, worked,
 * replied reads as prompt, summary, reply, summary, reply.
 *
 * The first stretch of work folds under the row the turn starts at: its prompt, or the call that
 * carries the turn. Every later stretch folds under its own first folded row, which the fold hides,
 * so no summary row shares its timeline position with a visible row and each summary keeps a real
 * row's place. A stretch opens independently of the others.
 *
 * A turn folds only once it is complete and its prompt is loaded. A stretch with no calls and no
 * reasoning does not fold, and a turn with no reply keeps every row as it is.
 */
export function collapseTurns(input: CollapseTurnsInput): TurnCollapse {
  const { tail } = input;
  const output: StreamItem[] = [];
  const summaryRowsByHostId = new Map<string, TurnSummaryItem>();
  const nestedItemIds = new Set<string>();
  const hostIdByFoldedMessageId = new Map<string, string>();
  const hostIdByHiddenRowId = new Map<string, string>();

  let runStart = 0;
  const flushRun = (runEnd: number) => {
    const prompt = tail[runStart - 1];
    const isClosed = runEnd < tail.length || !input.isLatestTurnOpen;
    if (!prompt || (prompt.kind !== "user_message" && prompt.kind !== "tool_call") || !isClosed) {
      output.push(...tail.slice(runStart, runEnd));
      return;
    }
    let cursor = runStart;
    for (;;) {
      const batch = findReplyBatch(tail, cursor, runEnd);
      if (!batch) {
        // Rows nothing answers keep their place, as they did before the fold.
        output.push(...tail.slice(cursor, runEnd));
        return;
      }
      const folded = tail.slice(cursor, batch.first);
      const tools = summarizeTurn(folded, input.getGroupedCalls);
      if (hasWork(tools)) {
        // A later stretch is hosted by the row it starts at, which is folded, so its summary is
        // the only visible row at that timeline position.
        const host = cursor === runStart ? prompt : tail[cursor]!;
        const expanded = input.expandedHostIds.has(host.id);
        const summary = summaryRow(
          host,
          expanded,
          tools,
          input.previousSummaryRowsByHostId.get(host.id),
        );
        summaryRowsByHostId.set(host.id, summary);
        const revealed = expanded
          ? folded.flatMap<StreamItem>((item) =>
              item.kind === "tool_call" || item.kind === "thought"
                ? [...(input.getGroupedCalls(item.id) ?? [item])]
                : [item],
            )
          : folded;
        for (const item of revealed) {
          if (staysVisibleWhenCollapsed(item)) continue;
          hostIdByFoldedMessageId.set(getStreamItemMessageId(item), host.id);
          if (expanded) nestedItemIds.add(item.id);
          else hostIdByHiddenRowId.set(item.id, host.id);
        }
        output.push(
          summary,
          ...(expanded ? revealed : folded.filter((item) => staysVisibleWhenCollapsed(item))),
        );
      } else {
        output.push(...folded);
      }
      output.push(...tail.slice(batch.first, batch.last));
      cursor = batch.last;
    }
  };

  for (let index = 0; index < tail.length; index += 1) {
    if (
      !(index === 0 && isTurnTrigger(tail[index]!)) &&
      !isTurnBoundary(tail[index - 1] ?? null, tail[index] ?? null)
    )
      continue;
    flushRun(index);
    output.push(tail[index]!);
    runStart = index + 1;
  }
  flushRun(tail.length);

  if (summaryRowsByHostId.size === 0) {
    return {
      tail,
      nestedItemIds: EMPTY_IDS,
      hostIdByFoldedMessageId: EMPTY_HOSTS,
      hostIdByHiddenRowId: EMPTY_HOSTS,
      summaryRowsByHostId: EMPTY_ROWS,
    };
  }
  return {
    tail: output,
    nestedItemIds,
    hostIdByFoldedMessageId,
    hostIdByHiddenRowId,
    summaryRowsByHostId,
  };
}
