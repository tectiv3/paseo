import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import { beforeAll, describe, expect, it } from "vitest";
import { i18n } from "@/i18n/i18next";
import { providerSubagentKey } from "./provider-store";
import {
  buildRunningSubagentsLabel,
  collectWorkspaceAgentIds,
  selectWorkspaceRunningSubagents,
} from "./workspace-running-subagents";

function child(
  id: string,
  parentAgentId: string,
  status: ProviderSubagentDescriptorPayload["status"],
  createdAt = "2026-10-07T10:00:00.000Z",
): ProviderSubagentDescriptorPayload {
  return {
    id,
    parentAgentId,
    provider: "claude",
    title: "Explore",
    description: null,
    status,
    createdAt,
    updatedAt: createdAt,
    toolCallId: id,
  };
}

function descriptorMap(
  serverId: string,
  children: ProviderSubagentDescriptorPayload[],
): Map<string, ProviderSubagentDescriptorPayload> {
  return new Map(
    children.map((subagent) => [
      providerSubagentKey(serverId, subagent.parentAgentId, subagent.id),
      subagent,
    ]),
  );
}

describe("selectWorkspaceRunningSubagents", () => {
  it("reports nothing when no child is running", () => {
    const descriptors = descriptorMap("server-1", [
      child("child-1", "agent-1", "completed"),
      child("child-2", "agent-1", "failed"),
    ]);

    expect(
      selectWorkspaceRunningSubagents(descriptors, {
        serverId: "server-1",
        parentAgentIds: new Set(["agent-1"]),
      }),
    ).toBeNull();
  });

  it("reports nothing when the workspace has no agents", () => {
    const descriptors = descriptorMap("server-1", [child("child-1", "agent-1", "running")]);

    expect(
      selectWorkspaceRunningSubagents(descriptors, {
        serverId: "server-1",
        parentAgentIds: new Set(),
      }),
    ).toBeNull();
  });

  it("counts the running child and counts the longest run from its createdAt", () => {
    const descriptors = descriptorMap("server-1", [
      // Older, but finished: the elapsed span must come from the running one.
      child("child-finished", "agent-1", "completed", "2026-10-07T09:00:00.000Z"),
      child("child-running", "agent-1", "running", "2026-10-07T10:52:00.000Z"),
    ]);

    const summary = selectWorkspaceRunningSubagents(descriptors, {
      serverId: "server-1",
      parentAgentIds: new Set(["agent-1"]),
    });

    expect(summary?.count).toBe(1);
    expect(summary?.longestRunningStartedAt.toISOString()).toBe("2026-10-07T10:52:00.000Z");
  });

  it("keeps two workspaces on one server apart", () => {
    const descriptors = descriptorMap("server-1", [
      child("child-a", "agent-a", "running"),
      child("child-b", "agent-b", "running", "2026-10-07T10:40:00.000Z"),
      child("child-b2", "agent-b", "running", "2026-10-07T10:30:00.000Z"),
    ]);
    // Same parent id, different server: the descriptor carries no serverId, so only the key
    // can exclude it.
    const mixed = new Map([
      ...descriptors,
      ...descriptorMap("server-2", [child("child-a", "agent-a", "running")]),
    ]);

    const summary = selectWorkspaceRunningSubagents(mixed, {
      serverId: "server-1",
      parentAgentIds: new Set(["agent-a"]),
    });

    expect(summary?.count).toBe(1);
    expect(summary?.longestRunningStartedAt.toISOString()).toBe("2026-10-07T10:00:00.000Z");
  });

  it("counts children of every root agent in the workspace", () => {
    const agents = [
      { id: "root-1", workspaceId: "workspace-1" },
      { id: "root-2", workspaceId: "workspace-1" },
      { id: "other-workspace-root", workspaceId: "workspace-2" },
    ];
    const parentAgentIds = collectWorkspaceAgentIds(agents, "workspace-1");
    const descriptors = descriptorMap("server-1", [
      child("child-1", "root-1", "running", "2026-10-07T10:10:00.000Z"),
      child("child-2", "root-2", "running", "2026-10-07T10:05:00.000Z"),
      child("child-3", "root-2", "completed", "2026-10-07T09:00:00.000Z"),
      child("child-4", "other-workspace-root", "running", "2026-10-07T09:30:00.000Z"),
    ]);

    const summary = selectWorkspaceRunningSubagents(descriptors, {
      serverId: "server-1",
      parentAgentIds,
    });

    expect(summary?.count).toBe(2);
    expect(summary?.longestRunningStartedAt.toISOString()).toBe("2026-10-07T10:05:00.000Z");
  });
});

describe("buildRunningSubagentsLabel", () => {
  // The real instance, so a key nobody added renders as the key and fails here.
  beforeAll(async () => {
    if (!i18n.isInitialized) {
      await i18n.init();
    }
  });

  it("renders count and longest duration on one line", () => {
    const now = Date.parse("2026-10-07T11:00:00.000Z");
    const label = buildRunningSubagentsLabel(
      i18n.t.bind(i18n),
      { count: 2, longestRunningStartedAt: new Date("2026-10-07T10:52:00.000Z") },
      now,
    );

    expect(label).toBe("2 running · 8m");
  });

  it("reads singular for one run", () => {
    const label = buildRunningSubagentsLabel(
      i18n.t.bind(i18n),
      { count: 1, longestRunningStartedAt: new Date("2026-10-07T10:59:32.000Z") },
      Date.parse("2026-10-07T11:00:00.000Z"),
    );

    expect(label).toBe("1 running · 28s");
  });
});
