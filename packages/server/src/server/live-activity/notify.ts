// Pure functions: ordinary notifications (APNs push-type alert) — when to send one (reusing the
// daemon's attention signal) and how to build its payload.
import type { Environment } from "./decide.js";
import {
  buildNotificationPreview,
  buildPermissionDetails,
  normalizeNotificationText,
} from "./preview.js";
import {
  clipChars,
  ERROR_MAX_CHARS,
  isNested,
  projectName,
  type AgentLite,
  type WorkspaceInfo,
} from "./summary.js";

export type AlertReason = "finished" | "error" | "permission";
const REASONS = new Set<string>(["finished", "error", "permission"]);

/** An attention timestamp older than this is not sent (a replayed or late event carries nothing new). */
export const ALERT_MAX_AGE_MS = 120_000;

/** requestId: for permission, the id of the newly appeared pending request (the app approves only that one, never a request the user has not seen). */
export interface AlertEvent {
  agent: AgentLite;
  reason: AlertReason;
  timestamp: string;
  requestId?: string;
}

/** The data source records, per agentId, the attentionTimestamp it has notified about (or seen as baseline) and the pending request ids. */
export interface Seen {
  ts: string | null;
  perms: string[];
}
export type NotifiedMap = Map<string, Seen>;

const permIds = (agent: AgentLite) => agent.pendingPermissions.map((p, i) => p.id ?? `#${i}`);
const seenOf = (agent: AgentLite): Seen => ({
  ts: agent.attentionTimestamp ?? null,
  perms: permIds(agent),
});

/**
 * Decide whether an incremental change warrants a notification, and record what was seen (the same
 * timestamp / the same permission request notifies once).
 * - Needs approval: the daemon does not set attention for permission requests (it only broadcasts the
 *   event), so this is decided by "a new pending request id appeared", matching how the daemon decides
 *   that a permission request just arrived.
 * - Finished / error: decided by requiresAttention + attentionReason + attentionTimestamp changes.
 * `agents` is this host's current agent table (used to recognise nested child sessions).
 */
export function checkAlert(
  agent: AgentLite,
  serverId: string,
  agents: ReadonlyMap<string, AgentLite>,
  notified: NotifiedMap,
  nowMs: number,
): AlertEvent | null {
  const prev = notified.get(agent.id);
  const now = seenOf(agent);
  notified.set(agent.id, now);
  if (agent.archivedAt || isNested(agent, serverId, agents)) return null;
  // First sighting of this agent (e.g. created and immediately needing approval): compare against an
  // empty set, since there were no requests before.
  const newPerm = now.perms.find((id) => !(prev?.perms ?? []).includes(id));
  if (newPerm !== undefined) {
    return { agent, reason: "permission", timestamp: `perm:${newPerm}`, requestId: newPerm };
  }
  const ts = now.ts;
  if (!agent.requiresAttention || !ts || ts === (prev?.ts ?? undefined)) return null;
  const reason = agent.attentionReason;
  // permission is already handled per pending request above; do not repeat it here.
  if (!reason || !REASONS.has(reason) || reason === "permission") return null;
  const at = Date.parse(ts);
  if (!Number.isFinite(at) || nowMs - at >= ALERT_MAX_AGE_MS) return null;
  return { agent, reason: reason as AlertReason, timestamp: ts };
}

/**
 * A whole list: baseline=true (first load / subscription snapshot / reconnect) only records the
 * baseline and sends nothing; baseline=false (polling mode, compared against the previous list) applies
 * the incremental rules. Agents no longer in the list are dropped from the record.
 */
export function scanAlerts(
  agents: ReadonlyMap<string, AgentLite>,
  serverId: string,
  notified: NotifiedMap,
  nowMs: number,
  baseline: boolean,
): AlertEvent[] {
  const events: AlertEvent[] = [];
  const stale = [...notified.keys()].filter((id) => !agents.has(id));
  for (const id of stale) notified.delete(id);
  for (const agent of agents.values()) {
    if (baseline) {
      notified.set(agent.id, seenOf(agent));
      continue;
    }
    const event = checkAlert(agent, serverId, agents, notified, nowMs);
    if (event) events.push(event);
  }
  return events;
}

export interface AlertPayload {
  aps: {
    alert: { title: string; body: string };
    sound: "default";
    category: "paseo.permission" | "paseo.finished";
    "thread-id": string;
  };
  serverId: string;
  agentId: string;
  reason: AlertReason;
  /** permission only: the pending request the notification is about. */
  requestId?: string;
}

const nonEmpty = (v: string | null | undefined): string | null => (v && v.trim() ? v : null);

/**
 * Build the notification payload (the app's tap / button handling reads the top-level serverId and
 * agentId). hostLabel is the name this device gave this host at registration time.
 * No subtitle; the body matches the official app: finished = a preview of the conversation's last reply
 * (assistantMessage, falling back to "project · host"), needs approval = a preview of that permission
 * request's description, error = lastError (whitespace collapsed, clipped to 200 chars).
 */
export function buildAlertPayload(input: {
  serverId: string;
  hostLabel: string;
  agent: AgentLite;
  reason: AlertReason;
  workspaces?: ReadonlyMap<string, WorkspaceInfo>;
  requestId?: string;
  /** finished only: the conversation's last reply (raw, unprocessed); null / omitted = unavailable. */
  assistantMessage?: string | null;
}): AlertPayload {
  const { serverId, agent, reason } = input;
  // The title uses the sidebar row name (the workspace title, else the agent title).
  const workspaceTitle = agent.workspaceId
    ? nonEmpty(input.workspaces?.get(agent.workspaceId)?.title)
    : null;
  const name = workspaceTitle ?? nonEmpty(agent.title) ?? "会话";
  let title: string, body: string;
  if (reason === "permission") {
    title = `需要你批准 · ${name}`;
    const first =
      agent.pendingPermissions.find(
        (p) => input.requestId !== undefined && p.id === input.requestId,
      ) ?? agent.pendingPermissions[0];
    body = buildNotificationPreview(buildPermissionDetails(first)) ?? "有一个权限请求等你处理";
  } else if (reason === "error") {
    title = `出错了 · ${name}`;
    const error = agent.lastError ? normalizeNotificationText(agent.lastError) : "";
    body = error ? clipChars(error, ERROR_MAX_CHARS) : "会话出错";
  } else {
    title = `完成 · ${name}`;
    const project = projectName(agent, input.workspaces);
    body =
      buildNotificationPreview(input.assistantMessage) ??
      ([project, input.hostLabel].filter(Boolean).join(" · ") || "回合已结束");
  }
  return {
    aps: {
      alert: { title, body },
      sound: "default",
      category: reason === "permission" ? "paseo.permission" : "paseo.finished",
      "thread-id": `${serverId}:${agent.id}`,
    },
    serverId,
    agentId: agent.id,
    reason,
    ...(reason === "permission" && input.requestId && !input.requestId.startsWith("#")
      ? { requestId: input.requestId }
      : {}),
  };
}

/** Which devices to alert: those with a non-empty alertToken that registered this host. */
export function alertTargets<
  D extends {
    alertToken: string | null;
    hosts: readonly { serverId: string; label: string }[];
  },
>(devices: Iterable<D>, serverId: string): { device: D; hostLabel: string }[] {
  const targets: { device: D; hostLabel: string }[] = [];
  for (const device of devices) {
    if (!device.alertToken) continue;
    const host = device.hosts.find((h) => h.serverId === serverId);
    if (host) targets.push({ device, hostLabel: host.label });
  }
  return targets;
}

/** The alerts flag register returns: whether this device gets ordinary notifications (has an alertToken and its environment has a key). */
export function alertsEnabled(
  device: { alertToken: string | null; environment: Environment },
  configuredFor: (env: Environment) => boolean,
): boolean {
  return !!device.alertToken && configuredFor(device.environment);
}
