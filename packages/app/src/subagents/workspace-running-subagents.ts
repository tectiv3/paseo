import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import type { TFunction } from "i18next";
import equal from "fast-deep-equal";
import { useMemo } from "react";
import { useStoreWithEqualityFn } from "zustand/traditional";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { formatDuration } from "@/utils/time";
import { useProviderSubagentStore } from "./provider-store";

export interface WorkspaceRunningSubagents {
  count: number;
  /** The oldest running child. The longest-running duration is counted from here. */
  longestRunningStartedAt: Date;
}

const EMPTY_AGENT_IDS: ReadonlySet<string> = new Set();

/**
 * Every agent id in one workspace, so a workspace's running children are found regardless of
 * which root agent spawned them. Reading the agent map directly rather than
 * `workspaceAgentActivity` matters: the activity index keeps one root per workspace, and a
 * second root's subagents would go uncounted.
 */
export function collectWorkspaceAgentIds(
  agents: Iterable<Pick<Agent, "id" | "workspaceId">>,
  workspaceId: string,
): Set<string> {
  const ids = new Set<string>();
  for (const agent of agents) {
    if (agent.workspaceId === workspaceId) {
      ids.add(agent.id);
    }
  }
  return ids;
}

export function selectWorkspaceRunningSubagents(
  descriptors: ReadonlyMap<string, ProviderSubagentDescriptorPayload>,
  input: { serverId: string; parentAgentIds: ReadonlySet<string> },
): WorkspaceRunningSubagents | null {
  if (input.parentAgentIds.size === 0) {
    return null;
  }
  // The descriptor carries no serverId, so the store key is the only thing that scopes it.
  const serverPrefix = `${input.serverId}\0`;
  let count = 0;
  let oldestCreatedMs: number | null = null;

  for (const [key, descriptor] of descriptors) {
    if (!key.startsWith(serverPrefix)) continue;
    if (descriptor.status !== "running" || !input.parentAgentIds.has(descriptor.parentAgentId)) {
      continue;
    }
    count += 1;
    const createdMs = Date.parse(descriptor.createdAt);
    if (Number.isFinite(createdMs) && (oldestCreatedMs === null || createdMs < oldestCreatedMs)) {
      oldestCreatedMs = createdMs;
    }
  }

  if (count === 0) {
    return null;
  }
  return {
    count,
    longestRunningStartedAt: new Date(oldestCreatedMs ?? Date.now()),
  };
}

/**
 * `N running · 8m` for the hover card. The duration is the oldest running child's elapsed
 * `createdAt` span — the same instant the subagent track counts from — not `updatedAt`, which is
 * the last event and under-reports between events.
 */
export function buildRunningSubagentsLabel(
  t: TFunction,
  summary: WorkspaceRunningSubagents,
  now: number = Date.now(),
): string {
  return t("workspace.hoverCard.runningSubagents", {
    count: summary.count,
    duration: formatDuration(now - summary.longestRunningStartedAt.getTime()),
  });
}

/** Live view over both stores: each is fed by WebSocket pushes, so the row keeps itself current. */
export function useWorkspaceRunningSubagents({
  serverId,
  workspaceId,
}: {
  serverId: string;
  workspaceId: string;
}): WorkspaceRunningSubagents | null {
  // Subscribed by map identity: the agent map is replaced when an agent is added, removed, or
  // updated, and left alone by stream ticks, so this does not walk the agents per tick.
  const agents = useSessionStore((state) => state.sessions[serverId]?.agents);
  const parentAgentIds = useMemo(
    () => (agents ? collectWorkspaceAgentIds(agents.values(), workspaceId) : EMPTY_AGENT_IDS),
    [agents, workspaceId],
  );

  return useStoreWithEqualityFn(
    useProviderSubagentStore,
    (state) => selectWorkspaceRunningSubagents(state.descriptors, { serverId, parentAgentIds }),
    equal,
  );
}
