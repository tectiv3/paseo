// Pure functions: given a device record and the current summary state, decide which APNs messages to
// send now, and how a push result is written back to the device record.
import { isActive, sameContent, type ContentState, type HostRef } from "./summary.js";

export type Environment = "development" | "production";

/** One iOS device's registration and push bookkeeping (persisted whole to devices.json). Times are ms. */
export interface Device {
  deviceId: string;
  bundleId: string;
  environment: Environment;
  pushToStartToken: string | null;
  activityToken: string | null;
  /** Device token for ordinary notifications (push-type alert); null = no ordinary notifications. */
  alertToken: string | null;
  hosts: HostRef[];
  /** When the current activity started (a start push or a fresh activityToken), used to rotate before the 8-hour cap. */
  activityStartedAt: number | null;
  /** When start was last pushed; no duplicate start within 2 minutes. */
  lastStartAt: number | null;
  /** Content and time of the last successful push, used to detect changes and the 10-minute keepalive. */
  lastSent: { state: ContentState; at: number } | null;
  /** Waiting count at the last successful push; an increase triggers an alert for this push. */
  lastSentWaiting: number;
}

/**
 * The fields a registration writes into a device record. The RPC schema that produces it is daemon-side
 * (it replaced the plugin's shared contract); omitted token fields keep the current value.
 */
export interface DeviceRegistration {
  deviceId: string;
  bundleId: string;
  environment: Environment;
  hosts: HostRef[];
  pushToStartToken?: string | null;
  activityToken?: string | null;
  alertToken?: string | null;
}

export type PushKind = "start" | "update" | "end";

export interface PushStep {
  kind: PushKind;
  /** Which token to push to. */
  tokenKind: "activity" | "pushToStart";
  token: string;
  priority: 10 | 5;
  payload: { aps: Record<string, unknown> };
  state: ContentState;
}

export const START_COOLDOWN_MS = 2 * 60 * 1000;
export const REFRESH_MS = 10 * 60 * 1000;
export const ROTATE_AFTER_MS = (7 * 60 + 45) * 60 * 1000;
/** Start succeeded but the app never reported an activity token (the phone was not connected): only retry this much later, so a duplicate activity is not pushed every 2 minutes. */
export const ORPHAN_RESTART_MS = 60 * 60 * 1000;
export const STALE_AFTER_SEC = 900;
export const DISMISS_AFTER_SEC = 300;
export const ATTRIBUTES_TYPE = "PaseoActivityAttributes";

/** 400 reasons that mean APNs considers the token dead and it must be dropped. */
const DEAD_TOKEN_REASONS = new Set(["BadDeviceToken", "Unregistered", "ExpiredToken"]);
export function isDeadToken(status: number | null, reason: string | null): boolean {
  return status === 410 || (status === 400 && reason !== null && DEAD_TOKEN_REASONS.has(reason));
}

function waitingAlert(state: ContentState) {
  const first = state.rows.find((r) => r.status === "waiting");
  return {
    title: "需要你处理",
    body: first?.title ?? `${state.waiting} 个会话等你处理`,
    sound: "default",
  };
}

export function buildPayload(
  kind: PushKind,
  state: ContentState,
  nowMs: number,
  opts: { alert?: Record<string, unknown>; dismissAt?: number } = {},
): { aps: Record<string, unknown> } {
  const now = Math.floor(nowMs / 1000);
  const aps: Record<string, unknown> = {
    timestamp: now,
    event: kind,
    "content-state": state,
    "stale-date": now + STALE_AFTER_SEC,
  };
  if (kind === "start") {
    aps["attributes-type"] = ATTRIBUTES_TYPE;
    aps.attributes = {};
  }
  if (kind === "end") aps["dismissal-date"] = opts.dismissAt ?? now + DISMISS_AFTER_SEC;
  if (opts.alert) aps.alert = opts.alert;
  return { aps };
}

/**
 * Decide the messages to send now, in order (a rotation is an end + start pair).
 * Inactive = running + waiting === 0.
 */
export function decide(device: Device, state: ContentState, nowMs: number): PushStep[] {
  const active = isActive(state);
  const waitingUp = state.waiting > device.lastSentWaiting;
  const steps: PushStep[] = [];

  const startStep = (): PushStep | null => {
    if (!device.pushToStartToken) return null;
    if (device.lastStartAt !== null && nowMs - device.lastStartAt < START_COOLDOWN_MS) {
      return null;
    }
    // start must carry an alert; when waiting grew, the "needs you" alert replaces the plain one.
    const alert = waitingUp
      ? waitingAlert(state)
      : { title: "Paseo", body: `${state.running + state.waiting} 个会话运行中` };
    return {
      kind: "start",
      tokenKind: "pushToStart",
      token: device.pushToStartToken,
      priority: 10,
      state,
      payload: buildPayload("start", state, nowMs, { alert }),
    };
  };

  if (!active) {
    if (device.activityToken) {
      steps.push({
        kind: "end",
        tokenKind: "activity",
        token: device.activityToken,
        priority: 10,
        state,
        payload: buildPayload("end", state, nowMs),
      });
    }
    return steps;
  }

  if (device.activityToken) {
    const startedAt = device.activityStartedAt;
    if (startedAt !== null && nowMs - startedAt >= ROTATE_AFTER_MS) {
      // Close to the 8-hour cap: end the old activity immediately, then start a new one.
      steps.push({
        kind: "end",
        tokenKind: "activity",
        token: device.activityToken,
        priority: 10,
        state,
        payload: buildPayload("end", state, nowMs, { dismissAt: Math.floor(nowMs / 1000) }),
      });
      const start = startStep();
      if (start) steps.push(start);
      return steps;
    }
    const last = device.lastSent;
    const changed = !last || !sameContent(last.state, state);
    if (changed || nowMs - last.at >= REFRESH_MS) {
      // When the device takes ordinary notifications, "needs approval" rings there, so this only
      // raises priority and carries no alert (otherwise it would ring twice).
      const withAlert = waitingUp && !device.alertToken;
      steps.push({
        kind: "update",
        tokenKind: "activity",
        token: device.activityToken,
        priority: waitingUp ? 10 : 5,
        state,
        payload: buildPayload(
          "update",
          state,
          nowMs,
          withAlert ? { alert: waitingAlert(state) } : {},
        ),
      });
    }
    return steps;
  }

  // Start already succeeded and the activity is presumably still live, only the token never arrived:
  // wait longer before retrying. activityStartedAt is only set when start succeeds and is cleared when
  // the activity ends or the token is dropped, so a failed start is not mistaken for this case.
  const orphan = device.activityStartedAt !== null;
  if (orphan && nowMs - (device.lastStartAt ?? 0) < ORPHAN_RESTART_MS) return steps;
  const start = startStep();
  if (start) steps.push(start);
  return steps;
}

/**
 * Everything ended and no activity token is left (so no end can be pushed): mark the record idle so the
 * next session can start immediately. Returns true when the record changed and needs persisting.
 */
export function settleIdle(device: Device, state: ContentState, nowMs: number): boolean {
  if (isActive(state) || device.activityToken) return false;
  if (!device.lastSent || !isActive(device.lastSent.state)) return false;
  device.lastSent = { state, at: nowMs };
  device.lastSentWaiting = 0;
  device.lastStartAt = null;
  device.activityStartedAt = null;
  return true;
}

/** An empty record for a new device. */
export function newDevice(
  input: Pick<DeviceRegistration, "deviceId" | "bundleId" | "environment">,
): Device {
  return {
    deviceId: input.deviceId,
    bundleId: input.bundleId,
    environment: input.environment,
    pushToStartToken: null,
    activityToken: null,
    alertToken: null,
    hosts: [],
    activityStartedAt: null,
    lastStartAt: null,
    lastSent: null,
    lastSentWaiting: 0,
  };
}

/** Write a registration into a device record (in place: an in-flight push writes back to the same object). Token fields omitted = keep the current value; null = clear. */
export function applyRegister(device: Device, input: DeviceRegistration, nowMs: number): Device {
  device.bundleId = input.bundleId;
  device.environment = input.environment;
  device.hosts = input.hosts.map((h) => ({ serverId: h.serverId, label: h.label }));
  if (input.pushToStartToken !== undefined) device.pushToStartToken = input.pushToStartToken;
  if (input.alertToken !== undefined) device.alertToken = input.alertToken;
  if (input.activityToken !== undefined) {
    if (input.activityToken === null) {
      // The app ended the activity (locally or the user swiped it away): the next session can start again.
      device.activityStartedAt = null;
      if (device.activityToken) {
        device.lastSent = null;
        device.lastSentWaiting = 0;
        device.lastStartAt = null;
      }
    } else if (input.activityToken !== device.activityToken) {
      device.activityStartedAt = nowMs;
    }
    device.activityToken = input.activityToken;
  }
  return device;
}

export interface PushResult {
  ok: boolean;
  status: number | null;
  reason: string | null;
}

/** Write a push result back into a device record (in place). Returns true when the record changed and needs persisting. */
export function applyResult(
  device: Device,
  step: PushStep,
  result: PushResult,
  nowMs: number,
): boolean {
  let changed = false;
  if (step.kind === "start") {
    device.lastStartAt = nowMs;
    changed = true;
  }
  if (result.ok) {
    device.lastSent = { state: step.state, at: nowMs };
    device.lastSentWaiting = step.state.waiting;
    if (step.kind === "start") device.activityStartedAt = nowMs;
    // The app may have registered a new token while this push was in flight; only drop the one just ended.
    if (step.kind === "end" && device.activityToken === step.token) {
      device.activityToken = null;
      device.activityStartedAt = null;
    }
    return true;
  }
  if (isDeadToken(result.status, result.reason)) {
    if (step.tokenKind === "activity" && device.activityToken === step.token) {
      device.activityToken = null;
      device.activityStartedAt = null;
    }
    if (step.tokenKind === "pushToStart" && device.pushToStartToken === step.token) {
      device.pushToStartToken = null;
    }
    return true;
  }
  return changed;
}
