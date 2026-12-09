// Pure functions: fold each host's agents into the live-activity content-state (same rules as the
// app's LiveActivityController.snapshot).

/** Only the agent fields the summary needs (from AgentSnapshotPayload). */
export interface AgentLite {
  id: string;
  title: string | null;
  status: string;
  pendingPermissions: readonly PermissionLite[];
  activeTurn?: { turnId: string; startedAt: string | null } | null;
  labels: Readonly<Record<string, string>>;
  archivedAt?: string | null;
  attentionReason?: string | null;
  /** The daemon's attention signal: true when the user should be alerted; attentionTimestamp is its ISO time. */
  requiresAttention?: boolean;
  attentionTimestamp?: string | null;
  lastError?: string | null;
  updatedAt: string;
  workspaceId?: string | null;
  cwd?: string | null;
}

/** Permission-request fields a notification needs (`description` is clipped to 300 chars). */
export interface PermissionLite {
  id?: string | null;
  title?: string | null;
  name?: string | null;
  kind?: string | null;
  description?: string | null;
}

export interface HostRef {
  serverId: string;
  label: string;
}

export interface ActivityRow {
  serverId: string;
  agentId: string;
  host: string;
  title: string;
  /** Project name (the sidebar's group name): the workspace's projectDisplayName, else the cwd's last segment. */
  project?: string;
  status: "waiting" | "failed" | "running";
  since?: number;
}

export interface ContentState {
  updatedAt: number;
  running: number;
  waiting: number;
  failed: number;
  rows: ActivityRow[];
  offline: string[];
}

export const MAX_ROWS = 4;
export const PARENT_AGENT_LABEL = "paseo.parent-agent-id";
export const PARENT_SERVER_LABEL = "paseo.parent-server-id";

export const ERROR_MAX_CHARS = 200;
/** Permission `description` is stored up to this many chars (the notification body only uses the first 220). */
export const PERMISSION_TEXT_MAX_CHARS = 300;

/** Clip by code point so emoji and rare characters are never split. */
export function clipChars(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join("") : text;
}

/** Keep only the fields the summary needs so a full snapshot is not held for long. */
export function toLite(agent: AgentLite): AgentLite {
  return {
    id: agent.id,
    title: agent.title ?? null,
    status: agent.status,
    pendingPermissions: (agent.pendingPermissions ?? []).map(toPermissionLite),
    activeTurn: agent.activeTurn ?? null,
    labels: agent.labels ?? {},
    archivedAt: agent.archivedAt ?? null,
    attentionReason: agent.attentionReason ?? null,
    requiresAttention: agent.requiresAttention === true,
    attentionTimestamp: agent.attentionTimestamp ?? null,
    // The notification body only uses the first 200 chars, so the whole error is not kept.
    lastError:
      typeof agent.lastError === "string" ? clipChars(agent.lastError, ERROR_MAX_CHARS) : null,
    updatedAt: agent.updatedAt,
    workspaceId: agent.workspaceId ?? null,
    cwd: agent.cwd ?? null,
  };
}

const textOrNull = (v: unknown): string | null => (typeof v === "string" ? v : null);

/**
 * Keep only the fields a notification needs. Tool input and metadata are dropped: they can contain
 * secrets from commands, and this text travels through Apple's push servers to a lock screen.
 */
function toPermissionLite(raw: unknown): PermissionLite {
  const p = (raw ?? {}) as PermissionLite;
  const description = textOrNull(p.description);
  return {
    id: textOrNull(p.id),
    title: textOrNull(p.title),
    name: textOrNull(p.name),
    kind: textOrNull(p.kind),
    description: description === null ? null : clipChars(description, PERMISSION_TEXT_MAX_CHARS),
  };
}

/** Nested child session: it has a parent label, the parent is on this host, and the parent is listed (not archived). */
export function isNested(
  agent: AgentLite,
  serverId: string,
  agents: ReadonlyMap<string, AgentLite>,
): boolean {
  const parentId = agent.labels[PARENT_AGENT_LABEL];
  if (!parentId) return false;
  const parentServer = agent.labels[PARENT_SERVER_LABEL];
  if (parentServer && parentServer !== serverId) return false;
  const parent = agents.get(parentId);
  return !!parent && !parent.archivedAt;
}

export function classify(agent: AgentLite): ActivityRow["status"] | null {
  if (agent.pendingPermissions.length > 0 || agent.attentionReason === "permission") {
    return "waiting";
  }
  if (agent.status === "error" || agent.attentionReason === "error") return "failed";
  if (agent.status === "running") return "running";
  return null;
}

const RANK: Record<ActivityRow["status"], number> = { waiting: 0, failed: 1, running: 2 };

function seconds(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms / 1000 : null;
}

/** One host's data: agents === null means unavailable (offline). */
export interface HostData {
  host: HostRef;
  agents: ReadonlyMap<string, AgentLite> | null;
  /** Workspace id → project name and workspace title (the app sidebar's group name and row name). */
  workspaces?: ReadonlyMap<string, WorkspaceInfo>;
}

export interface WorkspaceInfo {
  project: string;
  title: string | null;
}

/** Same rule as the app's projectName: the workspace's project display name, else the cwd's last segment. */
export function projectName(
  agent: AgentLite,
  workspaces?: ReadonlyMap<string, WorkspaceInfo>,
): string | undefined {
  const name = agent.workspaceId ? workspaces?.get(agent.workspaceId)?.project : undefined;
  if (name?.trim()) return name;
  const last = agent.cwd?.replace(/\/+$/, "").split("/").pop();
  return last ? last : undefined;
}

/**
 * Build one state, **merged by workspace** (like the app sidebar's groups + groupBucket):
 * - rows are grouped by the workspace of their top-level agents (not nested children), one row per workspace;
 * - the status is the most urgent of the group's top-level agents (waiting → failed → running), plus their
 *   nested children (recursively, so grandchildren count too); a child only contributes waiting/running
 *   (an errored child does not fail the workspace);
 * - the agent the row opens is the one that decided the status (a child is possible), newest wins on ties;
 *   the row name is the workspace title, else the top-level agent's title.
 * Counts are per workspace as well.
 */
export function buildState(hosts: readonly HostData[], nowSec: number): ContentState {
  const groups = new Map<string, Group>();
  const offline: string[] = [];
  for (const { host, agents, workspaces } of hosts) {
    if (!agents) {
      offline.push(host.label);
      continue;
    }
    const children = collectNestedChildren(host, agents);
    for (const root of agents.values()) {
      if (root.archivedAt || isNested(root, host.serverId, agents)) continue;
      const key = `${host.serverId}/${root.workspaceId ?? `agent:${root.id}`}`;
      let group = groups.get(key);
      if (!group) {
        group = { host, workspaces, best: null, recent: 0, since: null };
        groups.set(key, group);
      }
      considerWorkspace(group, root, children);
    }
  }
  const all: { row: ActivityRow; recent: number }[] = [];
  for (const group of groups.values()) {
    const entry = rowFor(group);
    if (entry) all.push(entry);
  }
  const count = (s: ActivityRow["status"]) => all.filter((g) => g.row.status === s).length;
  const running = count("running");
  const waiting = count("waiting");
  const failed = count("failed");
  all.sort((a, b) => RANK[a.row.status] - RANK[b.row.status] || b.recent - a.recent);
  return {
    updatedAt: nowSec,
    running,
    waiting,
    failed,
    rows: running + waiting > 0 ? all.slice(0, MAX_ROWS).map((g) => g.row) : [],
    offline,
  };
}

interface GroupPick {
  agent: AgentLite;
  root: AgentLite;
  status: ActivityRow["status"];
  at: number;
}

interface Group {
  host: HostRef;
  workspaces?: ReadonlyMap<string, WorkspaceInfo>;
  best: GroupPick | null;
  recent: number;
  since: number | null;
}

/** Parent agent id → its unarchived nested children. */
function collectNestedChildren(
  host: HostRef,
  agents: ReadonlyMap<string, AgentLite>,
): Map<string, AgentLite[]> {
  const children = new Map<string, AgentLite[]>();
  for (const agent of agents.values()) {
    if (agent.archivedAt || !isNested(agent, host.serverId, agents)) continue;
    const parentId = agent.labels[PARENT_AGENT_LABEL];
    const list = children.get(parentId);
    if (list) list.push(agent);
    else children.set(parentId, [agent]);
  }
  return children;
}

function considerAgent(
  group: Group,
  agent: AgentLite,
  root: AgentLite,
  status: ActivityRow["status"] | null,
): void {
  const at = seconds(agent.updatedAt) ?? 0;
  group.recent = Math.max(group.recent, at);
  if (!status) return;
  if (status === "running") {
    const started = seconds(agent.activeTurn?.startedAt);
    if (started !== null)
      group.since = group.since === null ? started : Math.min(group.since, started);
  }
  const best = group.best;
  if (
    !best ||
    RANK[status] < RANK[best.status] ||
    (RANK[status] === RANK[best.status] && at > best.at)
  ) {
    group.best = { agent, root, status, at };
  }
}

/** The root agent decides the workspace status; its nested children (recursively) may raise it. */
function considerWorkspace(
  group: Group,
  root: AgentLite,
  children: ReadonlyMap<string, AgentLite[]>,
): void {
  considerAgent(group, root, root, classify(root));
  const stack = [root.id];
  const seen = new Set(stack);
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    for (const child of children.get(id) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      const status = classify(child);
      considerAgent(
        group,
        child,
        root,
        status === "waiting" || status === "running" ? status : null,
      );
      stack.push(child.id);
    }
  }
}

function rowFor(group: Group): { row: ActivityRow; recent: number } | null {
  const best = group.best;
  if (!best) return null;
  const { agent, root, status } = best;
  const workspace = root.workspaceId ? group.workspaces?.get(root.workspaceId) : undefined;
  const row: ActivityRow = {
    serverId: group.host.serverId,
    agentId: agent.id,
    host: group.host.label,
    title: rowTitle(workspace, root),
    status,
  };
  const project = projectName(root, group.workspaces);
  if (project) row.project = project;
  // The running duration is the earliest turn start in this workspace (children included).
  if (status === "running" && group.since !== null) row.since = group.since;
  return { row, recent: group.recent };
}

/** Row name like the sidebar: the workspace title, else the top-level agent's title (never a child's). */
function rowTitle(workspace: WorkspaceInfo | undefined, root: AgentLite): string {
  if (workspace?.title?.trim()) return workspace.title;
  if (root.title?.trim()) return root.title;
  return "新会话";
}

export function isActive(state: ContentState): boolean {
  return state.running + state.waiting > 0;
}

/** Content comparison ignores updatedAt. */
export function sameContent(a: ContentState, b: ContentState): boolean {
  return JSON.stringify({ ...a, updatedAt: 0 }) === JSON.stringify({ ...b, updatedAt: 0 });
}
