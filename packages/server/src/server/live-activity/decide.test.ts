import { expect, test } from "vitest";

import {
  applyRegister,
  applyResult,
  decide,
  isDeadToken,
  newDevice,
  ORPHAN_RESTART_MS,
  REFRESH_MS,
  ROTATE_AFTER_MS,
  settleIdle,
  START_COOLDOWN_MS,
  type Device,
  type DeviceRegistration,
} from "./decide.js";
import { buildState, type AgentLite, type HostData } from "./summary.js";

const T0 = Date.parse("2026-11-04T10:00:00Z");
let seq = 0;
function agent(over: Partial<AgentLite> = {}): AgentLite {
  seq++;
  return {
    id: over.id ?? `a${seq}`,
    title: `会话${seq}`,
    status: "idle",
    pendingPermissions: [],
    activeTurn: null,
    labels: {},
    archivedAt: null,
    attentionReason: null,
    updatedAt: new Date(T0 - seq * 1000).toISOString(),
    ...over,
  };
}
function host(serverId: string, label: string, agents: AgentLite[]): HostData {
  return { host: { serverId, label }, agents: new Map(agents.map((a) => [a.id, a])) };
}
function device(over: Partial<Device> = {}): Device {
  return {
    deviceId: "dev1",
    bundleId: "com.example.app",
    environment: "development",
    pushToStartToken: "aa".repeat(32),
    activityToken: null,
    alertToken: null,
    hosts: [{ serverId: "s1", label: "Mac" }],
    activityStartedAt: null,
    lastStartAt: null,
    lastSent: null,
    lastSentWaiting: 0,
    ...over,
  };
}

const running = (n = 1) =>
  buildState(
    [
      host(
        "s1",
        "Mac",
        Array.from({ length: n }, () => agent({ status: "running" })),
      ),
    ],
    T0 / 1000,
  );
const idle = () => buildState([host("s1", "Mac", [agent()])], T0 / 1000);

test("active without an activity token: start to push-to-start with attributes and alert; no duplicate within 2 minutes", () => {
  const d = device();
  const [step, ...rest] = decide(d, running(2), T0);
  expect(rest.length).toBe(0);
  expect(step.kind).toBe("start");
  expect(step.tokenKind).toBe("pushToStart");
  expect(step.priority).toBe(10);
  const aps = step.payload.aps;
  expect(aps.event).toBe("start");
  expect(aps["attributes-type"]).toBe("PaseoActivityAttributes");
  expect(aps.attributes).toEqual({});
  expect(aps.alert).toEqual({ title: "Paseo", body: "2 个会话运行中" });
  expect(aps.timestamp).toBe(T0 / 1000);
  expect(aps["stale-date"]).toBe(T0 / 1000 + 900);
  applyResult(d, step, { ok: true, status: 200, reason: null }, T0);
  expect(d.lastStartAt).toBe(T0);
  expect(d.activityStartedAt).toBe(T0);
  expect(decide(d, running(3), T0 + START_COOLDOWN_MS - 1)).toEqual([]);
  // Start succeeded but the token never came back: do not re-send every 2 minutes, retry after an hour.
  expect(decide(d, running(3), T0 + START_COOLDOWN_MS)).toEqual([]);
  expect(decide(d, running(3), T0 + ORPHAN_RESTART_MS)[0].kind).toBe("start");
});

test("a failed start retries after 2 minutes", () => {
  const d = device();
  const [step] = decide(d, running(1), T0);
  applyResult(d, step, { ok: false, status: 500, reason: "InternalServerError" }, T0);
  expect(decide(d, running(1), T0 + START_COOLDOWN_MS - 1)).toEqual([]);
  expect(decide(d, running(1), T0 + START_COOLDOWN_MS)[0].kind).toBe("start");
});

test("rotation where end succeeds and start fails: retry after 2 minutes, not treated as a missing token", () => {
  const d = device({ activityToken: "ab".repeat(32), activityStartedAt: T0 - ROTATE_AFTER_MS });
  const [end, start] = decide(d, running(1), T0);
  expect(end.kind).toBe("end");
  expect(start.kind).toBe("start");
  applyResult(d, end, { ok: true, status: 200, reason: null }, T0);
  applyResult(d, start, { ok: false, status: 429, reason: "TooManyRequests" }, T0);
  expect(decide(d, running(1), T0 + START_COOLDOWN_MS)[0].kind).toBe("start");
});

test("everything ended with no token: settle idle so the next session starts immediately", () => {
  const d = device();
  const [step] = decide(d, running(1), T0);
  applyResult(d, step, { ok: true, status: 200, reason: null }, T0);
  expect(settleIdle(d, idle(), T0 + 1000)).toBe(true);
  expect(settleIdle(d, idle(), T0 + 2000)).toBe(false);
  expect(decide(d, running(1), T0 + 3000)[0].kind).toBe("start");
});

test("active with an activity token: a content change pushes update (priority 5), no change does not, 10-minute keepalive", () => {
  const d = device({ activityToken: "bb".repeat(32), activityStartedAt: T0 });
  const state = running(1);
  const [step] = decide(d, state, T0);
  expect(step.kind).toBe("update");
  expect(step.priority).toBe(5);
  expect(step.payload.aps.alert).toBeUndefined();
  applyResult(d, step, { ok: true, status: 200, reason: null }, T0);
  expect(decide(d, { ...state, updatedAt: state.updatedAt + 5 }, T0 + 1000)).toEqual([]);
  expect(decide(d, state, T0 + REFRESH_MS)[0].kind).toBe("update");
});

test("waiting growing: priority 10 with a needs-you alert", () => {
  const d = device({ activityToken: "bb".repeat(32), activityStartedAt: T0 });
  const state = buildState(
    [
      host("s1", "Mac", [
        agent({ status: "running", title: "修登录页", pendingPermissions: [{}] }),
      ]),
    ],
    T0 / 1000,
  );
  const [step] = decide(d, state, T0);
  expect(step.priority).toBe(10);
  expect(step.payload.aps.alert).toEqual({
    title: "需要你处理",
    body: "修登录页",
    sound: "default",
  });
  applyResult(d, step, { ok: true, status: 200, reason: null }, T0);
  // waiting did not grow again: back to priority 5
  const [again] = decide(d, running(1), T0 + 1000);
  expect(again.priority).toBe(5);
});

test("inactive with an activity token: end push (dismissal-date +300), token cleared on success; no push without a token", () => {
  const d = device({ activityToken: "bb".repeat(32), activityStartedAt: T0 });
  const [step] = decide(d, idle(), T0);
  expect(step.kind).toBe("end");
  expect(step.priority).toBe(10);
  expect(step.payload.aps["dismissal-date"]).toBe(T0 / 1000 + 300);
  expect((step.payload.aps["content-state"] as { running: number }).running).toBe(0);
  applyResult(d, step, { ok: true, status: 200, reason: null }, T0);
  expect(d.activityToken).toBeNull();
  expect(decide(d, idle(), T0 + 1000)).toEqual([]);
});

test("an activity 7h45m old: end first, then start", () => {
  const d = device({ activityToken: "bb".repeat(32), activityStartedAt: T0 - ROTATE_AFTER_MS });
  const steps = decide(d, running(1), T0);
  expect(steps.map((s) => s.kind)).toEqual(["end", "start"]);
  expect(steps[0].payload.aps["dismissal-date"]).toBe(T0 / 1000);
});

test("an activityToken that was cleared ends the current activity bookkeeping", () => {
  const registration: DeviceRegistration = {
    deviceId: "dev1",
    bundleId: "com.example.app",
    environment: "development",
    hosts: [{ serverId: "s1", label: "Mac" }],
  };
  const d = applyRegister(
    newDevice(registration),
    { ...registration, activityToken: "cd".repeat(32) },
    T0,
  );
  expect(d.activityStartedAt).toBe(T0);
  applyRegister(d, { ...registration, activityToken: null }, T0 + 1000);
  expect(d.activityToken).toBeNull();
  expect(d.activityStartedAt).toBeNull();
  expect(d.lastSent).toBeNull();
});

test("a registration keeps an omitted token field and clears an explicit null", () => {
  const registration: DeviceRegistration = {
    deviceId: "d1",
    bundleId: "com.example.app",
    environment: "production",
    hosts: [{ serverId: "s1", label: "Studio" }],
  };
  const d = applyRegister(
    newDevice(registration),
    { ...registration, alertToken: "ab".repeat(32) },
    T0,
  );
  expect(d.alertToken).toBe("ab".repeat(32));
  applyRegister(d, { ...registration, activityToken: "cd".repeat(32) }, T0);
  expect(d.alertToken).toBe("ab".repeat(32));
  applyRegister(d, { ...registration, alertToken: null }, T0);
  expect(d.alertToken).toBeNull();
});

test("with an alertToken, a waiting update is still priority 10 but carries no alert; start still does", () => {
  const state = buildState(
    [
      host("s1", "Mac", [
        agent({ status: "running", title: "修登录页", pendingPermissions: [{}] }),
      ]),
    ],
    T0 / 1000,
  );
  const d = device({
    activityToken: "bb".repeat(32),
    activityStartedAt: T0,
    alertToken: "ef".repeat(32),
  });
  const [step] = decide(d, state, T0);
  expect(step.kind).toBe("update");
  expect(step.priority).toBe(10);
  expect(step.payload.aps.alert).toBeUndefined();
  const [start] = decide(device({ alertToken: "ef".repeat(32) }), state, T0);
  expect(start.kind).toBe("start");
  expect(start.payload.aps.alert).toEqual({
    title: "需要你处理",
    body: "修登录页",
    sound: "default",
  });
});

// ---------- dead-token classification ----------

test("an invalid or dead APNs token is classified, never thrown", () => {
  expect(isDeadToken(410, "Unregistered")).toBe(true);
  expect(isDeadToken(410, null)).toBe(true);
  expect(isDeadToken(400, "BadDeviceToken")).toBe(true);
  expect(isDeadToken(400, "ExpiredToken")).toBe(true);
  expect(isDeadToken(400, "DeviceTokenNotForTopic")).toBe(false);
  expect(isDeadToken(400, null)).toBe(false);
  expect(isDeadToken(429, "TooManyRequests")).toBe(false);
  expect(isDeadToken(500, "InternalServerError")).toBe(false);
  expect(isDeadToken(null, null)).toBe(false);

  // A 410 clears the activity token instead of raising.
  const activity = device({ activityToken: "bb".repeat(32) });
  const [update] = decide(activity, running(1), T0);
  applyResult(activity, update, { ok: false, status: 500, reason: "InternalServerError" }, T0);
  expect(activity.activityToken).toBe("bb".repeat(32));
  applyResult(activity, update, { ok: false, status: 410, reason: "Unregistered" }, T0);
  expect(activity.activityToken).toBeNull();

  // A 400 BadDeviceToken clears the push-to-start token instead of raising.
  const starts = device();
  const [start] = decide(starts, running(1), T0);
  applyResult(starts, start, { ok: false, status: 400, reason: "BadDeviceToken" }, T0);
  expect(starts.pushToStartToken).toBeNull();
});
