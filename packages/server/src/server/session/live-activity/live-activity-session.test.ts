import { SessionInboundMessageSchema } from "@getpaseo/protocol/messages";
import { expect, test } from "vitest";

import type { LiveActivity } from "../../live-activity/index.js";
import { LiveActivityRpcHandlers, registerLiveActivityHandlers } from "../../live-activity/rpc.js";
import type { SessionOutboundMessage } from "../../messages.js";
import { LiveActivitySession, type LiveActivityRequest } from "./live-activity-session.js";

/** Parse the request the way the websocket layer does, before handing it to the session. */
function wire<T extends LiveActivityRequest>(request: T): T {
  return SessionInboundMessageSchema.parse(request) as T;
}

function sessionFor(la: Partial<LiveActivity>) {
  const rpc = new LiveActivityRpcHandlers();
  registerLiveActivityHandlers(rpc, la as LiveActivity);
  const emitted: SessionOutboundMessage[] = [];
  const session = new LiveActivitySession({ emit: (message) => emitted.push(message), rpc });
  return { session, emitted };
}

test("bark.status answers with the method's output directly in payload", async () => {
  const lastPush = { at: 1_700_000_000_000, ok: true, status: 200, reason: null };
  const la = {
    serverId: "host-1",
    bark: {
      status: () => ({
        configured: true,
        serverURL: "https://bark.example.com",
        notifyOnFinish: true,
        lastPush,
      }),
    },
  } as unknown as LiveActivity;
  const { session, emitted } = sessionFor(la);

  await session.handle(wire({ type: "bark.status", requestId: "bark-1" }));

  expect(emitted).toEqual([
    {
      type: "bark.status.response",
      payload: {
        requestId: "bark-1",
        configured: true,
        serverURL: "https://bark.example.com",
        notifyOnFinish: true,
        lastPush,
      },
    },
  ]);
  // The plugin transport nested the answer under `output`; these responses must not.
  expect(emitted[0]?.payload).not.toHaveProperty("output");
});

test("live_activity.status answers with the engine status directly in payload", async () => {
  const la = {
    status: () => ({
      configured: true,
      teamId: "TEAM123456",
      keyId: "KEY1234567",
      keys: {
        development: null,
        production: { teamId: "TEAM123456", keyId: "KEY1234567" },
      },
      devices: 2,
      lastPush: null,
    }),
  } as unknown as LiveActivity;
  const { session, emitted } = sessionFor(la);

  await session.handle(wire({ type: "live_activity.status", requestId: "status-1" }));

  expect(emitted).toEqual([
    {
      type: "live_activity.status.response",
      payload: {
        requestId: "status-1",
        configured: true,
        teamId: "TEAM123456",
        keyId: "KEY1234567",
        keys: {
          development: null,
          production: { teamId: "TEAM123456", keyId: "KEY1234567" },
        },
        devices: 2,
        lastPush: null,
      },
    },
  ]);
});

test("live_activity.register passes the input through and answers with its output", async () => {
  const registered: unknown[] = [];
  const la = {
    serverId: "host-1",
    register: async (input: unknown) => {
      registered.push(input);
    },
    configuredFor: () => true,
    alertsFor: () => true,
  } as unknown as LiveActivity;
  const { session, emitted } = sessionFor(la);

  await session.handle(
    wire({
      type: "live_activity.register",
      requestId: "register-1",
      deviceId: "device-1",
      bundleId: "com.example.paseo",
      environment: "production",
      pushToStartToken: "AA",
      hosts: [{ serverId: "host-1", label: "Mac" }],
    }),
  );

  expect(registered).toEqual([
    {
      deviceId: "device-1",
      bundleId: "com.example.paseo",
      environment: "production",
      pushToStartToken: "aa",
      hosts: [{ serverId: "host-1", label: "Mac" }],
    },
  ]);
  expect(emitted).toEqual([
    {
      type: "live_activity.register.response",
      payload: {
        requestId: "register-1",
        configured: true,
        serverId: "host-1",
        alerts: true,
        followsOfficialPolicy: true,
      },
    },
  ]);
});

test("an input the handler rejects propagates instead of silently dropping the request", async () => {
  const la = {
    register: async () => {},
    configuredFor: () => true,
    alertsFor: () => true,
    serverId: "host-1",
  } as unknown as LiveActivity;
  const { session, emitted } = sessionFor(la);

  await expect(
    session.handle(
      wire({
        type: "live_activity.register",
        requestId: "register-bad",
        deviceId: "device-1",
        bundleId: "not a bundle id",
        environment: "production",
        hosts: [],
      }),
    ),
  ).rejects.toThrow(/Invalid input for live_activity\.register: bundleId/);
  expect(emitted).toEqual([]);
});
