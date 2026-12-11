import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";

import { computeNotificationPlan, type ClientPresenceState } from "../agent-attention-policy.js";
import { BarkDelivery } from "./bark.js";
import {
  createLiveActivity,
  type ApnsTransport,
  type LiveActivityAttentionEvent,
} from "./index.js";
import type { LocalSnapshot } from "./local-source.js";
import { LiveActivityRpcHandlers, registerLiveActivityHandlers } from "./rpc.js";
import type { ScheduleSource } from "./schedule-notifications.js";
import type { AgentLite } from "./summary.js";
import type { ApnsKeys } from "./apns-client.js";
import type { Environment, PushResult } from "./decide.js";

const T0 = Date.parse("2026-12-10T09:00:00Z");
const SELF = "srv_self";

class FakeApns implements ApnsTransport {
  keys: ApnsKeys = {};
  sent: {
    env: Environment;
    token: string;
    topic: string;
    priority: number;
    payload: Record<string, unknown>;
    opts?: { pushType?: "liveactivity" | "alert"; collapseId?: string };
  }[] = [];

  setKeys(keys: ApnsKeys): void {
    this.keys = keys;
  }

  get configured(): boolean {
    return Object.keys(this.keys).length > 0;
  }

  configuredFor(env: Environment): boolean {
    return !!this.keys[env];
  }

  async send(
    env: Environment,
    token: string,
    topic: string,
    priority: number,
    payload: unknown,
    opts?: { pushType?: "liveactivity" | "alert"; collapseId?: string },
  ): Promise<PushResult> {
    this.sent.push({
      env,
      token,
      topic,
      priority,
      payload: payload as Record<string, unknown>,
      opts,
    });
    return { ok: true, status: 200, reason: null };
  }

  close(): void {}
}

function p8(): string {
  return generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
}

function agent(over: Partial<AgentLite> = {}): AgentLite {
  return {
    id: "agent-1",
    title: "修复登录",
    status: "idle",
    pendingPermissions: [],
    activeTurn: null,
    labels: {},
    archivedAt: null,
    attentionReason: null,
    requiresAttention: false,
    attentionTimestamp: null,
    updatedAt: new Date(T0 - 5_000).toISOString(),
    workspaceId: "ws-1",
    cwd: "/repo",
    ...over,
  };
}

function attention(over: Partial<LiveActivityAttentionEvent> = {}): LiveActivityAttentionEvent {
  return {
    serverId: SELF,
    agentId: "agent-1",
    reason: "finished",
    timestamp: new Date(T0).toISOString(),
    subscriptionId: SELF,
    shouldPush: true,
    notification: { title: "完成 · 修复登录", body: "改好了" },
    ...over,
  };
}

interface Fixture {
  dir: string;
  apns: FakeApns;
  la: ReturnType<typeof createLiveActivity>;
  rpc: LiveActivityRpcHandlers;
  state: { agents: AgentLite[]; schedule: ScheduleSource | null; now: number };
  settle(): Promise<void>;
}

async function fixture(registerOverrides: Record<string, unknown> = {}): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), "paseo-live-activity-engine-"));
  const apns = new FakeApns();
  const bark = new BarkDelivery(
    dir,
    async () => new Response(JSON.stringify({ code: 200 }), { status: 200 }),
    () => T0,
  );
  const state: { agents: AgentLite[]; schedule: ScheduleSource | null; now: number } = {
    agents: [],
    schedule: null,
    now: T0,
  };
  const la = createLiveActivity({
    serverId: SELF,
    dir,
    readSnapshot: async (): Promise<LocalSnapshot> => ({
      agents: new Map(state.agents.map((a) => [a.id, a])),
      workspaces: new Map([["ws-1", { project: "paseo", title: "登录" }]]),
    }),
    readSchedule: async () => state.schedule,
    readEnabled: () => true,
    readNotifyOnFinish: () => true,
    logger: () => {},
    now: () => state.now,
    tickMs: 60 * 60 * 1000,
    schedulePollMs: 60 * 60 * 1000,
    apns,
    bark,
  });
  onTestFinished(async () => {
    la.dispose();
    await rm(dir, { recursive: true, force: true });
  });
  const rpc = new LiveActivityRpcHandlers();
  registerLiveActivityHandlers(rpc, la);
  await la.ready;
  await rpc.invoke("live_activity.configure", {
    teamId: "TEAM123456",
    keyId: "KEY1234567",
    p8: p8(),
    environment: "production",
  });
  await rpc.invoke("live_activity.register", {
    deviceId: "dev-1",
    bundleId: "com.example.paseo",
    environment: "production",
    pushToStartToken: "aa".repeat(32),
    alertToken: "bb".repeat(32),
    hosts: [{ serverId: SELF, label: "Mac" }],
    ...registerOverrides,
  });
  return {
    dir,
    apns,
    la,
    rpc,
    state,
    settle: () => new Promise((resolve) => setTimeout(resolve, 30)),
  };
}

const present = (over: Partial<ClientPresenceState>): ClientPresenceState => ({
  appVisible: true,
  focusedAgentId: null,
  focusedTerminalId: null,
  lastActivityAtMs: T0,
  ...over,
});

function planFor(allStates: ClientPresenceState[], agentId = "agent-1"): boolean {
  return computeNotificationPlan({
    allStates,
    focusTarget: { kind: "agent", id: agentId },
    pushEligible: true,
    nowMs: T0,
  }).shouldPush;
}

test("a present client focused on the target agent suppresses the push", async () => {
  const f = await fixture({ pushToStartToken: null });
  f.state.agents.push(agent());
  await f.la.evaluateAll();
  const shouldPush = planFor([present({ focusedAgentId: "agent-1" })]);
  expect(shouldPush).toBe(false);

  f.la.handleAttention(attention({ shouldPush }));
  await f.settle();
  expect(f.apns.sent).toHaveLength(0);

  const status = (await f.rpc.invoke("live_activity.status", {})) as { lastPush: unknown };
  expect(status.lastPush).toBeNull();
});

test("a present client watching another agent is served in-app, so this daemon does not push", async () => {
  const f = await fixture({ pushToStartToken: null });
  f.state.agents.push(agent());
  // Evidence for the report: the daemon's plan selects a present client as the in-app recipient and
  // clears shouldPush even when it focuses a different agent.
  const shouldPush = planFor([present({ focusedAgentId: "agent-2" })]);
  expect(shouldPush).toBe(false);

  f.la.handleAttention(attention({ shouldPush }));
  await f.settle();
  expect(f.apns.sent).toHaveLength(0);
});

test("no client online pushes the ordinary notification", async () => {
  const f = await fixture({ pushToStartToken: null });
  f.state.agents.push(agent());
  await f.la.evaluateAll();
  const shouldPush = planFor([]);
  expect(shouldPush).toBe(true);

  f.la.handleAttention(attention({ shouldPush }));
  await f.settle();
  expect(f.apns.sent).toHaveLength(1);
  expect(f.apns.sent[0]).toMatchObject({
    env: "production",
    token: "bb".repeat(32),
    topic: "com.example.paseo",
    opts: { pushType: "alert", collapseId: "agent-1" },
  });
  const status = (await f.rpc.invoke("live_activity.status", {})) as {
    lastPush: { ok: boolean; status: number };
  };
  expect(status.lastPush).toMatchObject({ ok: true, status: 200 });
});

test("shouldPush false from the daemon plan never sends", async () => {
  const f = await fixture({ pushToStartToken: null });
  f.state.agents.push(agent());
  await f.la.evaluateAll();
  f.la.handleAttention(attention({ shouldPush: false, timestamp: new Date(T0 + 1).toISOString() }));
  await f.settle();
  expect(f.apns.sent).toHaveLength(0);
});

test("reason error never sends, even when the plan allows a push", async () => {
  const f = await fixture({ pushToStartToken: null });
  f.state.agents.push(agent({ status: "error", lastError: "boom" }));
  await f.la.evaluateAll();
  f.la.handleAttention(
    attention({ reason: "error", shouldPush: true, timestamp: new Date(T0 + 2).toISOString() }),
  );
  await f.settle();
  expect(f.apns.sent).toHaveLength(0);
});

test("permissionRequestId reaches the APNs payload", async () => {
  const f = await fixture({ pushToStartToken: null });
  f.state.agents.push(
    agent({
      status: "running",
      attentionReason: "permission",
      pendingPermissions: [{ id: "perm-1", title: "继承权限？", description: "允许 git push" }],
    }),
  );
  await f.la.evaluateAll();
  f.la.handleAttention(
    attention({
      reason: "permission",
      permissionRequestId: "perm-1",
      timestamp: new Date(T0 + 3).toISOString(),
      notification: { title: "需要你批准 · 登录", body: "允许 git push" },
    }),
  );
  await f.settle();
  expect(f.apns.sent).toHaveLength(1);
  const payload = f.apns.sent[0].payload as {
    requestId?: string;
    reason: string;
    aps: { category: string; alert: { title: string } };
  };
  expect(payload.requestId).toBe("perm-1");
  expect(payload.reason).toBe("permission");
  expect(payload.aps.category).toBe("paseo.permission");
  expect(payload.aps.alert.title).toBe("需要你批准 · 登录");
});

test("the same event delivered twice sends once", async () => {
  const f = await fixture({ pushToStartToken: null });
  f.state.agents.push(agent());
  await f.la.evaluateAll();
  const event = attention({ shouldPush: true, timestamp: new Date(T0 + 4).toISOString() });
  f.la.handleAttention(event);
  f.la.handleAttention(event);
  await f.settle();
  expect(f.apns.sent).toHaveLength(1);
});

test("registration normalizes tokens, validates bundleId and hex, and reports status", async () => {
  const f = await fixture();
  await expect(
    f.rpc.invoke("live_activity.register", {
      deviceId: "dev-bad",
      bundleId: "bad id",
      environment: "production",
      hosts: [],
    }),
  ).rejects.toThrow(/bundleId/);
  await expect(
    f.rpc.invoke("live_activity.register", {
      deviceId: "dev-bad",
      bundleId: "com.example.paseo",
      environment: "production",
      alertToken: "zz-not-hex",
      hosts: [],
    }),
  ).rejects.toThrow(/hex/);

  const registered = (await f.rpc.invoke("live_activity.register", {
    deviceId: "dev-2",
    bundleId: "com.example.paseo",
    environment: "production",
    alertToken: "CC".repeat(32),
    hosts: [{ serverId: SELF, label: "Mac" }],
  })) as { alerts: boolean; configured: boolean; serverId: string; followsOfficialPolicy: boolean };
  expect(registered).toEqual({
    alerts: true,
    configured: true,
    serverId: SELF,
    followsOfficialPolicy: true,
  });

  const status = (await f.rpc.invoke("live_activity.status", {})) as {
    configured: boolean;
    keys: { production: { keyId: string } | null };
    devices: number;
  };
  expect(status.configured).toBe(true);
  expect(status.keys.production?.keyId).toBe("KEY1234567");
  expect(status.devices).toBe(2);
});

test("live activity starts once per state and respects the start cooldown", async () => {
  const f = await fixture();
  await f.rpc.invoke("live_activity.unregister", { deviceId: "dev-1" });
  await f.rpc.invoke("live_activity.register", {
    deviceId: "dev-activity",
    bundleId: "com.example.paseo",
    environment: "production",
    pushToStartToken: "aa".repeat(32),
    hosts: [{ serverId: SELF, label: "Mac" }],
  });
  f.state.agents.push(
    agent({
      status: "running",
      activeTurn: { turnId: "t1", startedAt: new Date(T0 - 1_000).toISOString() },
    }),
  );
  await f.la.evaluateAll();
  await f.la.evaluateAll();
  expect(f.apns.sent).toHaveLength(1);
  expect(f.apns.sent[0]).toMatchObject({
    token: "aa".repeat(32),
    topic: "com.example.paseo",
    priority: 10,
  });
  expect((f.apns.sent[0].payload.aps as { event: string }).event).toBe("start");
});

test("schedule notification preference round-trips and polls the daemon's schedule record", async () => {
  const f = await fixture();
  f.state.schedule = {
    id: "schedule-a",
    name: "每日检查",
    prompt: "检查项目",
    target: { type: "new-agent", config: { title: null } },
    runs: [],
  };
  const disabled = (await f.rpc.invoke("schedule.notifications.read", {
    scheduleId: "schedule-a",
  })) as { enabled: boolean; revision: string; ready: boolean };
  expect(disabled).toEqual({ version: 1, enabled: false, revision: "missing", ready: true });

  const enabled = (await f.rpc.invoke("schedule.notifications.write", {
    scheduleId: "schedule-a",
    enabled: true,
    expectedRevision: "missing",
  })) as { enabled: boolean; revision: string };
  expect(enabled.enabled).toBe(true);
  await expect(
    f.rpc.invoke("schedule.notifications.write", {
      scheduleId: "schedule-a",
      enabled: false,
      expectedRevision: "missing",
    }),
  ).rejects.toThrow(/其他设备/);

  f.state.now = T0 + 10_000;
  f.state.schedule = {
    ...f.state.schedule!,
    runs: [
      {
        id: "run-1",
        status: "succeeded",
        endedAt: new Date(T0 + 5_000).toISOString(),
        agentId: null,
        output: "完成同步",
        error: null,
      },
    ],
  };
  await f.la.scheduleNotifications.poll();
  expect(f.apns.sent).toHaveLength(1);
  const payload = f.apns.sent[0].payload as {
    reason: string;
    scheduleId: string;
    aps: { category: string; alert: { body: string } };
  };
  expect(payload.reason).toBe("schedule_result");
  expect(payload.scheduleId).toBe("schedule-a");
  expect(payload.aps.category).toBe("paseo.schedule-result");
  expect(payload.aps.alert.body).toBe("完成同步");

  await f.la.scheduleNotifications.poll();
  expect(f.apns.sent).toHaveLength(1);
});
