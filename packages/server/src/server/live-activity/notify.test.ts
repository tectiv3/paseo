import { expect, test } from "vitest";

import {
  ALERT_MAX_AGE_MS,
  alertTargets,
  alertsEnabled,
  buildAlertPayload,
  checkAlert,
  scanAlerts,
  type NotifiedMap,
} from "./notify.js";
import { toLite, type AgentLite } from "./summary.js";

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
const iso = (ms: number) => new Date(ms).toISOString();
const attn = (reason: string, at: number, over: Partial<AgentLite> = {}) =>
  agent({ requiresAttention: true, attentionReason: reason, attentionTimestamp: iso(at), ...over });

test("alert decision: a baseline sends nothing, a changed timestamp sends once, the same timestamp only once", () => {
  const notified: NotifiedMap = new Map();
  const a = attn("finished", T0 - 1000, { id: "n1" });
  const list = new Map([[a.id, a]]);
  // A full snapshot only records the baseline (even inside the 120 second window)
  expect(scanAlerts(list, "s1", notified, T0, true)).toEqual([]);
  expect(checkAlert(a, "s1", list, notified, T0)).toBeNull();
  // A new timestamp sends once
  const b = { ...a, attentionTimestamp: iso(T0 - 500) };
  const ev = checkAlert(b, "s1", list, notified, T0);
  expect(ev?.reason).toBe("finished");
  expect(ev?.timestamp).toBe(iso(T0 - 500));
  expect(checkAlert(b, "s1", list, notified, T0 + 10)).toBeNull();
  // No attention required / reason outside the set sends nothing
  expect(
    checkAlert(
      { ...a, attentionTimestamp: iso(T0 - 100), requiresAttention: false },
      "s1",
      list,
      notified,
      T0,
    ),
  ).toBeNull();
  expect(
    checkAlert(
      { ...a, attentionTimestamp: iso(T0 - 90), attentionReason: null },
      "s1",
      list,
      notified,
      T0,
    ),
  ).toBeNull();
});

test("alert decision: nothing older than 120 seconds; no nested children and no archived agents", () => {
  const notified: NotifiedMap = new Map();
  const old = attn("error", T0 - ALERT_MAX_AGE_MS, { id: "old" });
  const parent = agent({ id: "par" });
  const child = agent({
    id: "kid",
    labels: { "paseo.parent-agent-id": "par" },
    pendingPermissions: [{ id: "rk" }],
  });
  const archived = attn("finished", T0 - 1000, { id: "arc", archivedAt: iso(T0) });
  const list = new Map([old, parent, child, archived].map((x) => [x.id, x]));
  for (const x of [old, child, archived])
    expect(checkAlert(x, "s1", list, notified, T0)).toBeNull();
  // Just inside 120 seconds still sends
  const fresh = attn("error", T0 - ALERT_MAX_AGE_MS + 1, { id: "fresh" });
  expect(checkAlert(fresh, "s1", list, notified, T0)?.reason).toBe("error");
});

test("nested children never produce an alert", () => {
  const notified: NotifiedMap = new Map();
  const root = agent({ id: "nr" });
  const kid = attn("finished", T0 - 1000, {
    id: "nk",
    labels: { "paseo.parent-agent-id": "nr" },
  });
  const list = new Map([root, kid].map((x) => [x.id, x]));
  expect(checkAlert(kid, "s1", list, notified, T0)).toBeNull();
});

test("polling: only the first list is a baseline, later ones are compared with the previous", () => {
  const notified: NotifiedMap = new Map();
  const a = agent({ id: "p1" });
  expect(scanAlerts(new Map([[a.id, a]]), "s1", notified, T0, true)).toEqual([]);
  const b = agent({ id: "p1", pendingPermissions: [{ id: "r1", title: "运行 npm test" }] });
  const events = scanAlerts(new Map([[b.id, b]]), "s1", notified, T0, false);
  expect(events.map((e) => e.agent.id)).toEqual(["p1"]);
  expect(scanAlerts(new Map([[b.id, b]]), "s1", notified, T0 + 30_000, false)).toEqual([]);
  // Agents no longer in the list are dropped from the record
  scanAlerts(new Map(), "s1", notified, T0, false);
  expect(notified.size).toBe(0);
});

test("payload: title / body / category for the three reasons, thread-id and top-level serverId / agentId", () => {
  const ws = new Map([["w1", { project: "宴小助", title: "修登录页" }]]);
  const perm = toLite({
    ...agent({ id: "ag1", title: "迁移数据" }),
    pendingPermissions: [
      { title: "运行 npm test", name: "Bash", kind: "tool", input: { big: "x" } },
    ],
  } as unknown as AgentLite);
  expect("input" in perm.pendingPermissions[0]).toBe(false);
  const p = buildAlertPayload({
    serverId: "s1",
    hostLabel: "Studio",
    agent: perm,
    reason: "permission",
  });
  expect(p).toEqual({
    aps: {
      alert: { title: "需要你批准 · 迁移数据", body: "运行 npm test" },
      sound: "default",
      category: "paseo.permission",
      "thread-id": "s1:ag1",
    },
    serverId: "s1",
    agentId: "ag1",
    reason: "permission",
  });
  const byName = buildAlertPayload({
    serverId: "s1",
    hostLabel: "Studio",
    agent: { ...perm, pendingPermissions: [{ name: "Bash" }] },
    reason: "permission",
  });
  expect(byName.aps.alert.body).toBe("Bash");
  expect(
    buildAlertPayload({
      serverId: "s1",
      hostLabel: "S",
      agent: { ...perm, pendingPermissions: [] },
      reason: "permission",
    }).aps.alert.body,
  ).toBe("有一个权限请求等你处理");

  const longError = "错".repeat(300);
  const err = toLite({ ...agent({ id: "ag2", title: "" }), lastError: longError } as AgentLite);
  const e = buildAlertPayload({ serverId: "s2", hostLabel: "mini", agent: err, reason: "error" });
  expect(e.aps.alert.title).toBe("出错了 · 会话");
  expect(e.aps.alert.body).toBe("错".repeat(200));
  expect(e.aps.category).toBe("paseo.finished");
  expect(
    buildAlertPayload({
      serverId: "s2",
      hostLabel: "mini",
      agent: { ...err, lastError: null },
      reason: "error",
    }).aps.alert.body,
  ).toBe("会话出错");

  const fin = agent({ id: "ag3", title: "写文档", workspaceId: "w1" });
  const f = buildAlertPayload({
    serverId: "s1",
    hostLabel: "Studio",
    agent: fin,
    reason: "finished",
    workspaces: ws,
  });
  // The title uses the workspace name (the sidebar row name), no subtitle; without a last reply the body is project · host
  expect(f.aps.alert.title).toBe("完成 · 修登录页");
  expect("subtitle" in f.aps.alert).toBe(false);
  expect(f.aps.alert.body).toBe("宴小助 · Studio");
  expect(f.aps.category).toBe("paseo.finished");
  expect(f.aps["thread-id"]).toBe("s1:ag3");
  expect(
    buildAlertPayload({
      serverId: "s1",
      hostLabel: "S",
      agent: agent({ cwd: "/x/foo" }),
      reason: "finished",
    }).aps.alert.body,
  ).toBe("foo · S");
  expect(
    buildAlertPayload({ serverId: "s1", hostLabel: "", agent: agent(), reason: "finished" }).aps
      .alert.body,
  ).toBe("回合已结束");
});

test("permission alerts are decided by a newly appeared pending request (the daemon sets no attention for those)", () => {
  const notified: NotifiedMap = new Map();
  const idleAgent = agent({ id: "q1", status: "running" });
  const list = new Map([[idleAgent.id, idleAgent]]);
  scanAlerts(list, "s1", notified, T0, true);
  // attentionReason=permission with no pending request: not alerted (a real daemon never produces this)
  expect(
    checkAlert(attn("permission", T0 - 1000, { id: "q1" }), "s1", list, notified, T0),
  ).toBeNull();
  const one = agent({
    id: "q1",
    status: "running",
    pendingPermissions: [{ id: "r1", title: "运行 npm test" }],
  });
  const e1 = checkAlert(one, "s1", list, notified, T0);
  expect(e1?.reason).toBe("permission");
  expect(e1?.timestamp).toBe("perm:r1");
  // The same request upserted again does not repeat
  expect(checkAlert(one, "s1", list, notified, T0 + 1000)).toBeNull();
  // Another new request sends again
  const two = agent({
    id: "q1",
    status: "running",
    pendingPermissions: [{ id: "r1" }, { id: "r2" }],
  });
  expect(checkAlert(two, "s1", list, notified, T0 + 2000)?.timestamp).toBe("perm:r2");
  // Once the requests are handled, finishing alerts as finished
  const done = attn("finished", T0 + 3000, { id: "q1" });
  expect(checkAlert(done, "s1", list, notified, T0 + 3500)?.reason).toBe("finished");
  // A pending request already present in the baseline does not send
  const n2: NotifiedMap = new Map();
  scanAlerts(new Map([[one.id, one]]), "s1", n2, T0, true);
  expect(checkAlert(one, "s1", list, n2, T0)).toBeNull();
});

test("a needs-approval notification carries the matching request id and shows that request's text", () => {
  const a = toLite({
    ...agent({ id: "ag9", title: "迁移" }),
    pendingPermissions: [
      { id: "r1", title: "旧请求" },
      { id: "r2", title: "运行 npm test" },
    ],
  } as unknown as AgentLite);
  const p = buildAlertPayload({
    serverId: "s1",
    hostLabel: "Studio",
    agent: a,
    reason: "permission",
    requestId: "r2",
  });
  expect(p.requestId).toBe("r2");
  expect(p.aps.alert.body).toBe("运行 npm test");
  const f = buildAlertPayload({
    serverId: "s1",
    hostLabel: "Studio",
    agent: a,
    reason: "finished",
  });
  expect("requestId" in f).toBe(false);
});

test("finished payloads preview the last reply, have no subtitle, fall back to project · host, and collapse error whitespace", () => {
  const ws = new Map([["w1", { project: "宴小助", title: "修登录页" }]]);
  const fin = agent({ id: "f1", title: "写文档", workspaceId: "w1" });
  const f = buildAlertPayload({
    serverId: "s1",
    hostLabel: "Studio",
    agent: fin,
    reason: "finished",
    workspaces: ws,
    assistantMessage: "## 已完成\n\n- 改了 **登录页**\n- 跑了测试",
  });
  expect(f.aps.alert).toEqual({ title: "完成 · 修登录页", body: "已完成 改了 登录页 跑了测试" });
  for (const assistantMessage of [null, undefined, "   "]) {
    expect(
      buildAlertPayload({
        serverId: "s1",
        hostLabel: "Studio",
        agent: fin,
        reason: "finished",
        workspaces: ws,
        assistantMessage,
      }).aps.alert.body,
    ).toBe("宴小助 · Studio");
  }
  const err = buildAlertPayload({
    serverId: "s1",
    hostLabel: "Studio",
    agent: { ...fin, lastError: "连接\n\n  失败  了" },
    reason: "error",
    workspaces: ws,
  });
  expect(err.aps.alert).toEqual({ title: "出错了 · 修登录页", body: "连接 失败 了" });
  const perm = buildAlertPayload({
    serverId: "s1",
    hostLabel: "Studio",
    agent: {
      ...fin,
      pendingPermissions: [{ id: "r1", title: "编辑文件", description: "src/a.ts" }],
    },
    reason: "permission",
    requestId: "r1",
    workspaces: ws,
  });
  expect(perm.aps.alert).toEqual({ title: "需要你批准 · 修登录页", body: "编辑文件 - src/a.ts" });
});

test("alert targets and the register alerts flag", () => {
  const withToken = {
    deviceId: "d1",
    alertToken: "ef".repeat(32),
    environment: "production" as const,
    hosts: [{ serverId: "s1", label: "Studio" }],
  };
  const otherHost = {
    deviceId: "d2",
    alertToken: "ef".repeat(32),
    environment: "production" as const,
    hosts: [{ serverId: "s9", label: "x" }],
  };
  const withoutToken = {
    deviceId: "d3",
    alertToken: null,
    environment: "production" as const,
    hosts: [{ serverId: "s1", label: "Studio" }],
  };
  expect(
    alertTargets([withToken, otherHost, withoutToken], "s1").map((t) => [
      t.device.deviceId,
      t.hostLabel,
    ]),
  ).toEqual([["d1", "Studio"]]);
  expect(alertsEnabled(withToken, (env) => env === "production")).toBe(true);
  expect(alertsEnabled(withToken, () => false)).toBe(false);
  expect(alertsEnabled(withoutToken, () => true)).toBe(false);
});
