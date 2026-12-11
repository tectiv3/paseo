// The in-process replacement for the plugin's server/sources.ts. The plugin subscribed to a session
// list over the plugin SDK; the daemon already owns that state, so this reads it directly. Only this
// host has data here: the other machines in a device's registration are other daemons with their own
// agent registries, so they are reported as unavailable rather than guessed at.
import type { ManagedAgent } from "../agent/agent-manager.js";
import type { AgentLite, HostData, WorkspaceInfo } from "./summary.js";
import {
  resolveProjectDisplayName,
  resolveWorkspaceDisplayName,
  type PersistedProjectRecord,
  type PersistedWorkspaceRecord,
} from "../workspace-registry.js";

export interface LocalSourceDeps {
  listAgents(): readonly ManagedAgent[];
  /** Persisted title/archive state, which is not part of the live agent record. */
  readAgentRecord(
    agentId: string,
  ): Promise<{ title?: string | null; archivedAt?: string | null } | null>;
  listWorkspaces(): Promise<readonly PersistedWorkspaceRecord[]>;
  listProjects(): Promise<readonly PersistedProjectRecord[]>;
}

export interface LocalSnapshot {
  agents: ReadonlyMap<string, AgentLite>;
  workspaces: ReadonlyMap<string, WorkspaceInfo>;
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function toLite(agent: ManagedAgent, archivedAt: string | null, title: string | null): AgentLite {
  const attention = agent.attention;
  return {
    id: agent.id,
    title,
    status: agent.lifecycle,
    pendingPermissions: [...agent.pendingPermissions.values()],
    activeTurn: agent.activeTurnId
      ? { turnId: agent.activeTurnId, startedAt: iso(agent.activeTurnStartedAt) }
      : null,
    labels: agent.labels,
    archivedAt,
    attentionReason: attention.requiresAttention ? attention.attentionReason : null,
    requiresAttention: attention.requiresAttention,
    attentionTimestamp: attention.requiresAttention
      ? attention.attentionTimestamp.toISOString()
      : null,
    lastError: agent.lastError ?? null,
    updatedAt: agent.updatedAt.toISOString(),
    workspaceId: agent.workspaceId ?? null,
    cwd: agent.cwd,
  };
}

/** Snapshot this daemon's agents and workspace names for the summary builder. */
export async function readLocalSnapshot(deps: LocalSourceDeps): Promise<LocalSnapshot> {
  const live = deps.listAgents();
  const [records, workspaces, projects] = await Promise.all([
    Promise.all(
      live.map(async (agent) => [agent.id, await deps.readAgentRecord(agent.id)] as const),
    ),
    deps.listWorkspaces(),
    deps.listProjects(),
  ]);
  const recordsById = new Map(records);

  const projectsById = new Map(projects.map((project) => [project.projectId, project]));
  const workspaceInfo = new Map<string, WorkspaceInfo>();
  for (const workspace of workspaces) {
    const project = projectsById.get(workspace.projectId);
    workspaceInfo.set(workspace.workspaceId, {
      project: project ? resolveProjectDisplayName(project) : "",
      title: resolveWorkspaceDisplayName(workspace),
    });
  }

  const agents = new Map<string, AgentLite>();
  for (const agent of live) {
    const record = recordsById.get(agent.id) ?? null;
    const lite = toLite(agent, record?.archivedAt ?? null, record?.title ?? null);
    if (!lite.archivedAt) agents.set(lite.id, lite);
  }
  return { agents, workspaces: workspaceInfo };
}

/** One host's data for the summary: this daemon's own snapshot, everything else unavailable. */
export function hostDataFor(
  host: { serverId: string; label: string },
  selfServerId: string,
  snapshot: LocalSnapshot,
): HostData {
  return host.serverId === selfServerId
    ? { host, agents: snapshot.agents, workspaces: snapshot.workspaces }
    : { host, agents: null };
}
