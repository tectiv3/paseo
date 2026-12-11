import type { AgentAddress } from "@getpaseo/protocol/addresses";
import { useHosts } from "@/runtime/host-runtime";
import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import Archive from "lucide-react-native/icons/archive";
import Minimize2 from "lucide-react-native/icons/minimize-2";
import Unlink from "lucide-react-native/icons/unlink";
import X from "lucide-react-native/icons/x";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { LiveElapsed } from "@/components/message";
import { LoadingSpinner } from "@/components/ui/loading-spinner";
import { useProviderIcon } from "@/components/provider-icons";
import { useMenuContext } from "@/components/ui/menu";
import { ComposerTrackActions, ComposerTrackPill, ComposerTrackRow } from "@/composer/tracks";
import { mutedIconColorMapping } from "@/components/ui/icon-button-chrome";
import { ToolbarButton, paneContentToolbarIconSize } from "@/components/ui/pane-content-toolbar";
import { StatusBadge } from "@/components/ui/status-badge";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useRevealsWithoutHover } from "@/hooks/hover-reveal";
import {
  WorkspaceTabIcon,
  type WorkspaceTabPresentation,
} from "@/screens/workspace/workspace-tab-presentation";
import type { Theme } from "@/styles/theme";
import { formatDuration } from "@/utils/time";
import { useAgentFactsLine } from "@/panels/agent-facts-line";
import { getPanelManifest } from "@/panels/panel-manifest";
import { useSheetPanePage } from "@/screens/workspace/sheet-pane";
import type { SheetTab } from "@/stores/workspace-layout-store";
import type { SubagentRow } from "./select";
import type { ArchiveFinishedStatus } from "./use-archive-finished";
import type { ProviderSubagentCapability } from "./provider-store";
import { useProviderSubagentControl } from "./use-provider-subagent-control";
import {
  buildSubagentPillPresentation,
  buildSubagentRowPresentationData,
  buildSubagentTerminalStatusPresentation,
  countFinishedSubagents,
  resolveRunningStartedAt,
  resolveTerminalSubagentStatus,
} from "./track-presentation";

const ThemedArchive = withUnistyles(Archive);
const ThemedUnlink = withUnistyles(Unlink);
const ThemedX = withUnistyles(X);
const ThemedMinimize2 = withUnistyles(Minimize2);
const ThemedSpinner = withUnistyles(LoadingSpinner);

const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });
const foregroundMutedColorMapping = (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
});

export interface SubagentsTrackProps {
  serverId: string;
  rows: SubagentRow[];
  onOpenSubagent: (address: AgentAddress) => void;
  onOpenProviderSubagent: (parentAgentId: string, subagentId: string) => void;
  /**
   * The sheet a row opens, or null when it opens as a tab. A sheet replaces the list in place and
   * Back returns to it; a tab replaces the list's pane, so choosing it ends the list.
   */
  sheetTabFor: (row: SubagentRow) => SheetTab | null;
  onArchiveSubagent: (address: AgentAddress) => void;
  onArchiveFinished?: () => void;
  archiveFinishedStatus?: ArchiveFinishedStatus;
  onDetachSubagent?: (address: AgentAddress) => void;
}

const IDLE_ARCHIVE_FINISHED_STATUS: ArchiveFinishedStatus = { kind: "idle" };

const ROW_ICON_SIZE = 14;

/** The value the running ticker last reported, and the start it was measured from. */
interface ReportedElapsed {
  startedAtMs: number;
  elapsedMs: number;
}

function useRowPresentation(row: SubagentRow, serverId: string): WorkspaceTabPresentation {
  const icon = useProviderIcon(row.provider, serverId);
  const data = buildSubagentRowPresentationData(row);
  return {
    ...data,
    tooltip: data.label,
    modified: false,
    showCloseButton: getPanelManifest(data.kind).showCloseButton,
    icon,
  };
}

export function SubagentsTrack({
  serverId,
  rows,
  onOpenSubagent,
  onOpenProviderSubagent,
  sheetTabFor,
  onArchiveSubagent,
  onArchiveFinished,
  archiveFinishedStatus = IDLE_ARCHIVE_FINISHED_STATUS,
  onDetachSubagent,
}: SubagentsTrackProps): ReactElement | null {
  const { t } = useTranslation();
  const sheetPanePage = useSheetPanePage();

  const isArchivingFinished = archiveFinishedStatus.kind === "archiving";
  const isArchiveFinishedFailed = archiveFinishedStatus.kind === "failed";
  if (rows.length === 0 && !isArchivingFinished && !isArchiveFinishedFailed) {
    return null;
  }

  const pill = buildSubagentPillPresentation(t, rows);
  const finishedCount = countFinishedSubagents(rows);
  const showArchiveFinished = finishedCount > 0 || isArchivingFinished || isArchiveFinishedFailed;
  const sheets = rows.map(sheetTabFor);
  const pages = sheets.flatMap((sheet) => (sheet ? [sheetPanePage(sheet)] : []));

  return (
    <ComposerTrackPill
      pages={pages}
      testID="subagents-track-header"
      segments={pill.segments}
      accessibilityLabel={pill.accessibilityLabel}
      panelTitle={t("subagents.title")}
    >
      {showArchiveFinished && onArchiveFinished ? (
        <ComposerTrackActions divided={rows.length > 0}>
          <ArchiveFinishedRow
            status={archiveFinishedStatus}
            disabled={isArchivingFinished}
            onPress={onArchiveFinished}
          />
        </ComposerTrackActions>
      ) : null}
      {rows.map((row, index) => (
        <SubagentsTrackRow
          key={row.kind === "paseo" ? `${row.address.serverId}:${row.id}` : row.id}
          row={row}
          serverId={serverId}
          onOpenSubagent={onOpenSubagent}
          onOpenProviderSubagent={onOpenProviderSubagent}
          sheetTabId={sheets[index]?.tab.tabId ?? null}
          onArchiveSubagent={onArchiveSubagent}
          onDetachSubagent={onDetachSubagent}
        />
      ))}
    </ComposerTrackPill>
  );
}

/**
 * Bulk archive, as a row above the list rather than an icon next to the count. The pill has no
 * header to hang an icon off, and a destructive-ish action reads better with its name attached.
 */
function ArchiveFinishedRow({
  status,
  disabled,
  onPress,
}: {
  status: ArchiveFinishedStatus;
  disabled: boolean;
  onPress: () => void;
}): ReactElement {
  const { t } = useTranslation();

  const renderRow = useCallback(
    ({ active }: { active: boolean }) => (
      <>
        <ThemedArchive
          size={ROW_ICON_SIZE}
          uniProps={active ? foregroundColorMapping : foregroundMutedColorMapping}
        />
        <Text style={styles.rowLabel} numberOfLines={1}>
          {t("subagents.archiveFinishedAction")}
        </Text>
        {status.kind === "archiving" ? (
          <Text style={styles.rowTrailing} testID="subagents-track-archive-progress">
            {status.completedCount}/{status.totalCount}
          </Text>
        ) : null}
        {status.kind === "failed" ? (
          <Text style={styles.rowTrailing} testID="subagents-track-archive-failed">
            {t("subagents.archiveFinishedRetry", {
              failed: status.failedCount,
              total: status.totalCount,
            })}
          </Text>
        ) : null}
      </>
    ),
    [status, t],
  );

  return (
    <ComposerTrackRow
      accessibilityLabel={t("subagents.archiveFinishedAction")}
      testID="subagents-track-archive-finished"
      disabled={disabled}
      // Progress and the retry count land on this row, so the panel is where the result of
      // pressing it shows up. Dismissing would hide the thing the press produces.
      closeOnSelect={false}
      onPress={onPress}
    >
      {renderRow}
    </ComposerTrackRow>
  );
}

interface SubagentsTrackRowProps {
  serverId: string;
  row: SubagentRow;
  onOpenSubagent: (address: AgentAddress) => void;
  onOpenProviderSubagent: (parentAgentId: string, subagentId: string) => void;
  /** The sheet page the row opens in place of the list, when it opens in a sheet. */
  sheetTabId: string | null;
  onArchiveSubagent: (address: AgentAddress) => void;
  onDetachSubagent?: (address: AgentAddress) => void;
}

function SubagentsTrackRow({
  serverId,
  row,
  onOpenSubagent,
  onOpenProviderSubagent,
  sheetTabId,
  onArchiveSubagent,
  onDetachSubagent,
}: SubagentsTrackRowProps): ReactElement {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const revealsWithoutHover = useRevealsWithoutHover();
  const { open: isPanelOpen } = useMenuContext("SubagentsTrackRow");
  const rowServerId = row.kind === "paseo" ? row.address.serverId : serverId;
  const hostLabel = useHosts().find((host) => host.serverId === rowServerId)?.label ?? rowServerId;
  const presentation = useRowPresentation(row, rowServerId);
  const displayLabel =
    presentation.titleState === "loading" ? t("common.states.loading") : presentation.label;
  const handlePress = useCallback(() => {
    if (row.kind === "provider") {
      onOpenProviderSubagent(row.parentAgentId, row.id);
    } else {
      onOpenSubagent(row.address);
    }
  }, [onOpenProviderSubagent, onOpenSubagent, row]);
  const handleArchivePress = useCallback(() => {
    if (row.kind === "paseo") onArchiveSubagent(row.address);
  }, [onArchiveSubagent, row]);
  const handleDetachPress = useCallback(() => {
    if (row.kind === "paseo") onDetachSubagent?.(row.address);
  }, [onDetachSubagent, row]);
  const actionsAlwaysVisible = revealsWithoutHover;
  const runningStartedAt = resolveRunningStartedAt(row);
  const terminalStatus = resolveTerminalSubagentStatus(row);
  const terminalBadge = terminalStatus
    ? buildSubagentTerminalStatusPresentation(t, terminalStatus)
    : null;
  const runningStartedAtMs = runningStartedAt?.getTime() ?? null;
  // `ComposerTrackRow` names the row with one label and hides its children from a screen reader,
  // so the duration a sighted reader sees in the rail has to reach `accessibilityLabel` too. The
  // ticker stays the only clock; this mirrors the value it reports, tagged with the start it was
  // measured from so a new turn is never named with the previous turn's duration.
  const [reportedElapsed, setReportedElapsed] = useState<ReportedElapsed | null>(null);
  const reportElapsed = useCallback(
    (elapsedMs: number) => {
      if (runningStartedAtMs === null) return;
      setReportedElapsed({ startedAtMs: runningStartedAtMs, elapsedMs });
    },
    [runningStartedAtMs],
  );
  const elapsedMs =
    runningStartedAtMs !== null && reportedElapsed?.startedAtMs === runningStartedAtMs
      ? reportedElapsed.elapsedMs
      : null;
  let accessibilityLabel = displayLabel;
  if (elapsedMs !== null) {
    accessibilityLabel = t("subagents.runningForAccessibility", {
      label: displayLabel,
      duration: formatDuration(elapsedMs),
    });
  } else if (terminalBadge) {
    accessibilityLabel = `${displayLabel}, ${terminalBadge.label}`;
  }

  // The paseo row and a controllable provider row each render their own cluster; a provider row
  // without capabilities renders nothing at all.
  const renderActions = useCallback(
    (active: boolean) => {
      const visible = actionsAlwaysVisible || active;
      if (row.kind === "paseo") {
        return (
          <SubagentRowActions
            rowId={row.id}
            displayLabel={displayLabel}
            compact={isCompact}
            visible={visible}
            onDetachPress={onDetachSubagent ? handleDetachPress : undefined}
            onArchivePress={handleArchivePress}
          />
        );
      }
      if (!row.controls) return null;
      return (
        <ProviderSubagentRowActions
          serverId={serverId}
          parentAgentId={row.parentAgentId}
          subagentId={row.id}
          actions={row.controls.actions}
          displayLabel={displayLabel}
          compact={isCompact}
          visible={visible}
        />
      );
    },
    [
      actionsAlwaysVisible,
      displayLabel,
      handleArchivePress,
      handleDetachPress,
      isCompact,
      onDetachSubagent,
      row,
      serverId,
    ],
  );

  const renderRow = useCallback(
    ({ active }: { active: boolean }) => (
      <>
        <WorkspaceTabIcon presentation={presentation} backdrop={active ? "surface2" : "surface1"} />
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {displayLabel}
          </Text>
          {row.kind === "paseo" ? (
            <>
              <SubagentFacts rowId={row.id} text={rowServerId !== serverId ? hostLabel : ""} />
              <PaseoSubagentFacts serverId={rowServerId} agentId={row.id} />
            </>
          ) : (
            <SubagentFacts rowId={row.id} text={presentation.subtitle} />
          )}
        </View>
        {terminalBadge ? (
          <StatusBadge size="xs" label={terminalBadge.label} variant={terminalBadge.variant} />
        ) : null}
        {runningStartedAt ? (
          <LiveElapsed
            startedAt={runningStartedAt}
            active={isPanelOpen}
            style={styles.rowElapsed}
            testID={`subagents-track-row-elapsed-${row.id}`}
            onElapsedChange={reportElapsed}
          />
        ) : null}
        {renderActions(active)}
      </>
    ),
    [
      displayLabel,
      isPanelOpen,
      presentation,
      reportElapsed,
      renderActions,
      row.kind,
      row.id,
      serverId,
      rowServerId,
      hostLabel,
      runningStartedAt,
      terminalBadge,
    ],
  );

  return (
    <ComposerTrackRow
      accessibilityLabel={accessibilityLabel}
      testID={`subagents-track-row-${row.id}`}
      opensPage={sheetTabId ?? undefined}
      onPress={handlePress}
    >
      {renderRow}
    </ComposerTrackRow>
  );
}

/** The same facts line the agent's sheet shows when it opens without its composer. */
function PaseoSubagentFacts({ serverId, agentId }: { serverId: string; agentId: string }) {
  const text = useAgentFactsLine(serverId, agentId);
  return <SubagentFacts rowId={agentId} text={text} />;
}

function SubagentFacts({ rowId, text }: { rowId: string; text: string | null }) {
  if (!text) return null;
  return (
    <Text style={styles.rowFacts} numberOfLines={1} testID={`subagents-track-row-facts-${rowId}`}>
      {text}
    </Text>
  );
}

function SubagentRowActions({
  rowId,
  displayLabel,
  compact,
  visible,
  onDetachPress,
  onArchivePress,
}: {
  rowId: string;
  displayLabel: string;
  compact: boolean;
  visible: boolean;
  onDetachPress?: () => void;
  onArchivePress: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const iconSize = paneContentToolbarIconSize(compact);
  return (
    <View
      style={visible ? styles.actionClusterVisible : styles.actionClusterHidden}
      pointerEvents={visible ? "auto" : "none"}
    >
      {onDetachPress ? (
        <SubagentActionButton
          label={t("subagents.detachAction", { label: displayLabel })}
          tooltipLabel={t("subagents.detachTooltip")}
          compact={compact}
          onPress={onDetachPress}
          testID={`subagents-track-detach-${rowId}`}
        >
          <ThemedUnlink size={iconSize} uniProps={mutedIconColorMapping} />
        </SubagentActionButton>
      ) : null}
      <SubagentActionButton
        label={t("subagents.archiveAction", { label: displayLabel })}
        tooltipLabel={t("subagents.archiveTooltip")}
        compact={compact}
        onPress={onArchivePress}
        testID={`subagents-track-archive-${rowId}`}
      >
        <ThemedArchive size={iconSize} uniProps={mutedIconColorMapping} />
      </SubagentActionButton>
    </View>
  );
}

function ProviderSubagentRowActions({
  serverId,
  parentAgentId,
  subagentId,
  actions,
  displayLabel,
  compact,
  visible,
}: {
  serverId: string;
  parentAgentId: string;
  subagentId: string;
  actions: readonly ProviderSubagentCapability[];
  displayLabel: string;
  compact: boolean;
  visible: boolean;
}): ReactElement {
  const { t } = useTranslation();
  const iconSize = paneContentToolbarIconSize(compact);
  const { pendingAction, run } = useProviderSubagentControl({
    serverId,
    parentAgentId,
    subagentId,
  });
  const handleStopPress = useCallback(() => run("stop"), [run]);
  const handleBackgroundPress = useCallback(() => run("background"), [run]);
  const isPending = pendingAction !== null;
  return (
    <View
      style={visible ? styles.actionClusterVisible : styles.actionClusterHidden}
      pointerEvents={visible ? "auto" : "none"}
    >
      {actions.includes("stop") ? (
        <SubagentActionButton
          label={t("subagents.stopAction", { label: displayLabel })}
          tooltipLabel={t("subagents.stopTooltip")}
          compact={compact}
          disabled={isPending}
          onPress={handleStopPress}
          testID={`subagents-track-stop-${subagentId}`}
        >
          {pendingAction === "stop" ? (
            <ThemedSpinner size="small" uniProps={mutedIconColorMapping} />
          ) : (
            <ThemedX size={iconSize} uniProps={mutedIconColorMapping} />
          )}
        </SubagentActionButton>
      ) : null}
      {actions.includes("background") ? (
        <SubagentActionButton
          label={t("subagents.backgroundAction", { label: displayLabel })}
          tooltipLabel={t("subagents.backgroundTooltip")}
          compact={compact}
          disabled={isPending}
          onPress={handleBackgroundPress}
          testID={`subagents-track-background-${subagentId}`}
        >
          {pendingAction === "background" ? (
            <ThemedSpinner size="small" uniProps={mutedIconColorMapping} />
          ) : (
            <ThemedMinimize2 size={iconSize} uniProps={mutedIconColorMapping} />
          )}
        </SubagentActionButton>
      ) : null}
    </View>
  );
}

/** The standard icon action, with a tooltip that names the action without repeating the row. */
function SubagentActionButton({
  label,
  tooltipLabel,
  compact,
  disabled = false,
  onPress,
  testID,
  children,
}: {
  label: string;
  tooltipLabel: string;
  compact: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID: string;
  children: ReactNode;
}): ReactElement {
  const tooltip = useMemo(
    () => <Text style={styles.tooltipText}>{tooltipLabel}</Text>,
    [tooltipLabel],
  );
  return (
    <ToolbarButton
      label={label}
      tooltip={tooltip}
      tooltipSide="top"
      compact={compact}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      {children}
    </ToolbarButton>
  );
}

const styles = StyleSheet.create((theme) => ({
  // `flexBasis: "auto"` rather than `flex: 1`: a zero-basis label contributes nothing to the row's
  // intrinsic width, so the panel measures itself at its floor and truncates every label at once.
  rowLabel: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minWidth: 0,
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
  },
  // Title over facts. The facts sit under the title rather than beside it, so a long task name
  // keeps the row's full width and neither line truncates the other.
  rowText: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: "auto",
    minWidth: 0,
  },
  rowTitle: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
  },
  rowFacts: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  // The running timer trails the row, outside the text block, so it never crowds the title and its
  // own width is all it takes from the row. It does not shrink: a duration squeezed into an
  // ellipsis is a duration that lies. The row's height is fixed by the rail's `minHeight`, so
  // mounting or unmounting the timer cannot resize it.
  rowElapsed: {
    flexShrink: 0,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  // Progress on the archive row. It shrinks twice as fast as the label, so a long retry count
  // gives way first instead of squeezing the thing that names the row.
  rowTrailing: {
    flexShrink: 2,
    minWidth: 0,
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  actionClusterVisible: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    opacity: 1,
  },
  actionClusterHidden: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1],
    opacity: 0,
  },
  tooltipText: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foreground,
  },
}));
