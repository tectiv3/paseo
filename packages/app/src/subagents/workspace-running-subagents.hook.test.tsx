// @vitest-environment jsdom

import type { ProviderSubagentDescriptorPayload } from "@getpaseo/protocol/messages";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useSessionStore, type Agent } from "@/stores/session-store";
import { providerSubagentKey, useProviderSubagentStore } from "./provider-store";
import { useWorkspaceRunningSubagents } from "./workspace-running-subagents";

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

/** The hook only reads `id` and `workspaceId` off an agent, so the rest is deliberately absent. */
function fakeAgentEntries(entries: Array<{ id: string; workspaceId: string }>): Map<string, Agent> {
  return new Map(entries.map((entry) => [entry.id, entry as unknown as Agent]));
}

function pushAgents(serverId: string, agents: Map<string, Agent>): void {
  useSessionStore.setState(
    (state) =>
      ({
        sessions: {
          ...state.sessions,
          [serverId]: { ...state.sessions[serverId], agents },
        },
      }) as never,
  );
}

function pushDescriptors(children: ProviderSubagentDescriptorPayload[]): void {
  useProviderSubagentStore.setState({
    descriptors: new Map(
      children.map((subagent) => [
        providerSubagentKey("server-1", subagent.parentAgentId, subagent.id),
        subagent,
      ]),
    ),
  });
}

afterEach(() => {
  useSessionStore.setState({ sessions: {} });
  useProviderSubagentStore.setState({ descriptors: new Map() });
});

describe("useWorkspaceRunningSubagents", () => {
  it("recomputes from WebSocket pushes to either store", () => {
    pushAgents("server-1", fakeAgentEntries([{ id: "agent-1", workspaceId: "workspace-1" }]));
    pushDescriptors([child("child-1", "agent-1", "running")]);

    const { result } = renderHook(() =>
      useWorkspaceRunningSubagents({ serverId: "server-1", workspaceId: "workspace-1" }),
    );
    expect(result.current?.count).toBe(1);

    // A child appearing under the same parent.
    act(() =>
      pushDescriptors([
        child("child-1", "agent-1", "running"),
        child("child-2", "agent-1", "running", "2026-10-07T09:55:00.000Z"),
      ]),
    );
    expect(result.current?.count).toBe(2);
    expect(result.current?.longestRunningStartedAt.toISOString()).toBe("2026-10-07T09:55:00.000Z");

    // A second root agent joining the workspace pulls its children into the count.
    act(() =>
      pushAgents(
        "server-1",
        fakeAgentEntries([
          { id: "agent-1", workspaceId: "workspace-1" },
          { id: "agent-2", workspaceId: "workspace-1" },
        ]),
      ),
    );
    act(() =>
      pushDescriptors([
        child("child-1", "agent-1", "running"),
        child("child-3", "agent-2", "running", "2026-10-07T09:50:00.000Z"),
      ]),
    );
    expect(result.current?.count).toBe(2);
    expect(result.current?.longestRunningStartedAt.toISOString()).toBe("2026-10-07T09:50:00.000Z");

    // Nothing running: the row is gone.
    act(() => pushDescriptors([child("child-1", "agent-1", "completed")]));
    expect(result.current).toBeNull();
  });
});
