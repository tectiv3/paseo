import type { TFunction } from "i18next";
import type { ComposerTrackPillSegment } from "@/composer/tracks";
import type { StatusBadgeVariant } from "@/components/ui/status-badge";
import type { SidebarStateBucket } from "@/utils/sidebar-agent-state";
import type { AgentLifecycleStatus } from "@getpaseo/protocol/agent-lifecycle";
import { STATUS_BUCKET_ORDER } from "@/utils/sidebar-agent-state";
import type { ProviderSubagentRow, SubagentRow } from "./select";
import { isFinishedSubagent } from "./archive-finished";
import { providerSubagentLifecycleStatus } from "./provider-store";

function presentationStatus(row: SubagentRow) {
  if (row.kind === "paseo") {
    if (row.turn.phase === "open") return "running";
    return row.status === "running" ? "idle" : row.status;
  }
  return providerSubagentLifecycleStatus(row.status);
}

/**
 * A child's mark reports what it is doing, not whether anyone read it: the track is where a
 * failed child stays visible after the parent's own attention is cleared.
 */
export function deriveSubagentStatusBucket(
  status: AgentLifecycleStatus,
  backgroundWork?: { count: number } | null,
): SidebarStateBucket {
  if (status === "error") return "failed";
  if (status === "running" || (backgroundWork?.count ?? 0) > 0) return "running";
  return "done";
}

export interface SubagentRowPresentationData {
  key: string;
  kind: "agent";
  label: string;
  subtitle: string;
  titleState: "ready" | "loading";
  statusBucket: SidebarStateBucket | null;
}

export function buildSubagentRowPresentationData(row: SubagentRow): SubagentRowPresentationData {
  // The task distinguishes siblings in a fan-out, so it names the row when present. Providers
  // own the compact secondary context because model, effort, and usage semantics differ.
  const description = resolveRowLabel(row.description);
  const title = resolveRowLabel(row.title);
  const label = description ?? title;
  const providerSubtitle = row.kind === "provider" ? resolveRowLabel(row.subtitle) : null;
  const subtitle = providerSubtitle ?? (description ? title : null);
  const status = presentationStatus(row);
  return {
    key: `${row.kind}_subagent_${row.id}`,
    kind: "agent",
    label: label ?? "",
    subtitle: subtitle ?? "",
    titleState: label ? "ready" : "loading",
    statusBucket: deriveSubagentStatusBucket(
      status,
      row.kind === "paseo" ? row.backgroundWork : undefined,
    ),
  };
}

type ActiveStatusBucket = Exclude<SidebarStateBucket, "done">;

/** The sidebar's list order, minus the state that earns no mark. */
const ACTIVE_STATUS_BUCKET_ORDER = STATUS_BUCKET_ORDER.filter(
  (bucket): bucket is ActiveStatusBucket => bucket !== "done",
);

/** One state the pill reports, and how many children are in it. */
interface SubagentStatusCount {
  bucket: ActiveStatusBucket;
  count: number;
}

/** Everything the pill draws. Built together so no mark can end up next to another one's count. */
export interface SubagentPillPresentation {
  segments: ComposerTrackPillSegment[];
  accessibilityLabel: string;
}

/**
 * What the pill says about a fan-out, and which marks it says it with.
 *
 * A mark and a number sitting together answer the same question, so the pill cannot collapse a
 * mixed fan-out into the most urgent state the way a sidebar project row does: a red dot beside
 * "1 failed" over a child that is still working says the fan-out has stopped. Every state present
 * gets its own mark and its own count, in the order the sidebar's status groups list them.
 *
 * It stays one line because subagent rows only ever reach three states — see
 * `buildSubagentRowPresentationData`, which reports no attention of its own — so the pill is two
 * segments at worst, and falls back to naming what it opens once nothing is happening.
 */
export function buildSubagentPillPresentation(
  t: TFunction,
  rows: readonly SubagentRow[],
): SubagentPillPresentation {
  const counts = summarizeSubagentStatus(rows);
  if (counts.length === 0) {
    const label = totalLabel(t, rows.length);
    return { segments: [{ bucket: null, text: label }], accessibilityLabel: label };
  }
  const labels = counts.map(({ bucket, count }) => statusLabel(t, bucket, count));
  return {
    segments: counts.map(({ bucket }, index) => ({ bucket, text: labels[index] ?? "" })),
    // Marks separate the segments on screen; a screen reader needs the pause spelled out.
    accessibilityLabel: labels.join(", "),
  };
}

/** Wording comes from the sidebar's status groups — one name per state across the whole app. */
function statusLabel(t: TFunction, bucket: ActiveStatusBucket, count: number): string {
  switch (bucket) {
    case "running":
      return t("subagents.pillLabelWorking", { count });
    case "failed":
      return t("subagents.pillLabelFailed", { count });
    case "needs_input":
      return count === 1
        ? t("subagents.pillLabelNeedsInputOne")
        : t("subagents.pillLabelNeedsInputMany", { count });
    case "attention":
      return t("subagents.pillLabelReadyToReview", { count });
  }
}

/** Nothing is happening, so the pill is back to naming what it opens. */
function totalLabel(t: TFunction, total: number): string {
  return total === 1 ? t("subagents.pillLabelOne") : t("subagents.pillLabelMany", { count: total });
}

/**
 * Empty when every child is done: a finished fan-out is not worth a colour above the composer.
 */
function summarizeSubagentStatus(rows: readonly SubagentRow[]): SubagentStatusCount[] {
  const buckets = rows.map((row) => buildSubagentRowPresentationData(row).statusBucket);
  return ACTIVE_STATUS_BUCKET_ORDER.flatMap((bucket) => {
    const count = buckets.filter((candidate) => candidate === bucket).length;
    return count > 0 ? [{ bucket, count }] : [];
  });
}

export function countFinishedSubagents(rows: readonly SubagentRow[]): number {
  return rows.filter(isFinishedSubagent).length;
}

type TerminalProviderSubagentStatus = Exclude<ProviderSubagentRow["status"], "running">;

export interface SubagentTerminalStatusPresentation {
  label: string;
  variant: StatusBadgeVariant;
}

const TERMINAL_STATUS_PRESENTATION = {
  // State names come from the sidebar's status groups, so the track never teaches a second word
  // for the same state. Only `canceled` is new: the sidebar folds it into `done`.
  completed: { key: "sidebar.statusBucket.done", variant: "success" },
  failed: { key: "sidebar.statusBucket.failed", variant: "error" },
  canceled: { key: "subagents.statusCanceled", variant: "muted" },
} as const satisfies Record<TerminalProviderSubagentStatus, SubagentStatusSpec>;

interface SubagentStatusSpec {
  key: string;
  variant: StatusBadgeVariant;
}

/**
 * The terminal state a provider row keeps on display, or null while it still runs. A provider child
 * outlives the tool call that spawned it, so its row is the only place left to say how it ended.
 * Managed agents are skipped: opening one shows its own status in a full pane.
 */
export function resolveTerminalSubagentStatus(
  row: SubagentRow,
): TerminalProviderSubagentStatus | null {
  if (row.kind !== "provider" || row.status === "running") return null;
  return row.status;
}

export function buildSubagentTerminalStatusPresentation(
  t: TFunction,
  status: TerminalProviderSubagentStatus,
): SubagentTerminalStatusPresentation {
  const spec = TERMINAL_STATUS_PRESENTATION[status];
  return { label: t(spec.key), variant: spec.variant };
}

/**
 * The instant a running row's timer counts from, or null when nothing is running — a finished row
 * shows no duration at all, so the caller mounts no ticker for it.
 *
 * A provider child only says when it was created. A managed agent also knows when its current turn
 * opened, and that span is the one the row is counting; `createdAt` is the fallback for a turn that
 * opened without a start time.
 */
export function resolveRunningStartedAt(row: SubagentRow): Date | null {
  if (presentationStatus(row) !== "running") {
    return null;
  }
  if (row.kind === "provider") {
    return row.createdAt;
  }
  // Unreachable through `presentationStatus`, which reports a managed agent as running only while
  // its turn is open; the check is what narrows the turn for the compiler.
  return row.turn.phase === "open" ? (row.turn.startedAt ?? row.createdAt) : null;
}

export function resolveRowLabel(title: string | null | undefined): string | null {
  if (typeof title !== "string") {
    return null;
  }
  const normalized = title.trim();
  if (!normalized) {
    return null;
  }
  if (normalized.toLowerCase() === "new agent") {
    return null;
  }
  return normalized;
}
