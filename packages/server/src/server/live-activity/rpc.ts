// The live-activity RPC surface. The native client keeps calling `plugin.rpc.invoke.request` with the
// plugin id it always used; this daemon answers that id in-process instead of starting a plugin
// process, so the path does not depend on pluginsEnabled. Method names and input shapes are the
// plugin's contracts, with `activity.*` renamed to `live_activity.*` and `presence.report` dropped
// (the daemon computes the push decision itself).
import type { ZodType, output as ZodOutput } from "zod";
import { z } from "zod";

import type { LiveActivity } from "./index.js";

export const LIVE_ACTIVITY_PLUGIN_ID = "live-activity";

export interface LiveActivityRpcServer {
  handle<Schema extends ZodType>(
    method: string,
    input: Schema,
    handler: (input: ZodOutput<Schema>) => unknown,
  ): void;
}

/** Method → handler registry; the Session dispatches the live-activity plugin id here. */
export class LiveActivityRpcHandlers {
  private readonly handlers = new Map<string, { input: ZodType; run: (input: never) => unknown }>();

  handle<Schema extends ZodType>(
    method: string,
    input: Schema,
    handler: (value: ZodOutput<Schema>) => unknown,
  ): void {
    this.handlers.set(method, {
      input,
      run: handler as (value: never) => unknown,
    });
  }

  async invoke(method: string, input: unknown): Promise<unknown> {
    const handler = this.handlers.get(method);
    if (!handler) throw new Error(`Unknown live-activity method: ${method}`);
    const parsed = handler.input.safeParse(input);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(
        `Invalid input for ${method}: ${issue ? `${issue.path.join(".") || "(input)"} ${issue.message}` : "invalid"}`,
      );
    }
    return handler.run(parsed.data as never);
  }
}

// Tokens are pasted into the APNs request path, so only hex is accepted; the app sends lowercase and
// uppercase is normalized here.
const token = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[0-9a-fA-F]+$/, "令牌必须是 hex")
  .transform((value) => value.toLowerCase());

// bundleId becomes the apns-topic header.
const bundleId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9.-]+$/, "bundleId 不合法");

const scheduleId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

const environment = z.enum(["development", "production"]);

export const registerInput = z.object({
  deviceId: z.string().min(1).max(200),
  bundleId,
  environment,
  // Omitted = keep the current value; null = clear.
  pushToStartToken: token.nullable().optional(),
  activityToken: token.nullable().optional(),
  // The device token for ordinary notifications (registerForRemoteNotifications).
  alertToken: token.nullable().optional(),
  hosts: z
    .array(z.object({ serverId: z.string().min(1).max(200), label: z.string().max(200) }))
    .max(50),
});

const barkStatusOutput = z.object({
  configured: z.boolean(),
  serverURL: z.string().nullable(),
  notifyOnFinish: z.boolean(),
  lastPush: z
    .object({
      at: z.number(),
      ok: z.boolean(),
      status: z.number().nullable(),
      reason: z.string().nullable(),
    })
    .nullable(),
});

export function registerLiveActivityHandlers(
  server: LiveActivityRpcServer,
  la: LiveActivity,
): void {
  server.handle("live_activity.register", registerInput, async (input) => {
    await la.register(input);
    return {
      configured: la.configuredFor(input.environment),
      serverId: la.serverId,
      alerts: la.alertsFor(input.deviceId),
      // The daemon computed shouldPush for every attention event; there is no presence fallback.
      followsOfficialPolicy: true as const,
    };
  });

  server.handle(
    "live_activity.unregister",
    z.object({ deviceId: z.string().min(1).max(200) }),
    async (input) => ({
      ok: await la.unregister(input.deviceId),
    }),
  );

  server.handle(
    "live_activity.configure",
    z.object({
      teamId: z.string(),
      keyId: z.string(),
      p8: z.string(),
      environment: environment.optional(),
    }),
    async (input) => {
      await la.configure(input);
      return { configured: true };
    },
  );

  server.handle("live_activity.status", z.object({}), () => la.status());

  server.handle("bark.status", z.object({}), () => barkStatusOutput.parse(la.bark.status()));
  server.handle("bark.configure", z.object({ pushURL: z.string().min(1).max(4096) }), (input) =>
    la.bark.configure(la.serverId, input.pushURL),
  );
  server.handle("bark.preferences", z.object({ notifyOnFinish: z.boolean() }), (input) =>
    la.bark.setNotifyOnFinish(la.serverId, input.notifyOnFinish),
  );
  server.handle("bark.clear", z.object({}), () => la.bark.clear());
  server.handle("bark.test", z.object({}), () => la.bark.test(la.serverId));

  server.handle(
    "schedule.notifications.read",
    z.object({ scheduleId: scheduleId.optional() }),
    (input) => la.scheduleNotifications.read(la.serverId, input.scheduleId),
  );
  server.handle(
    "schedule.notifications.write",
    z.object({ scheduleId, enabled: z.boolean(), expectedRevision: z.string() }),
    (input) =>
      la.scheduleNotifications.write(
        la.serverId,
        input.scheduleId,
        input.enabled,
        input.expectedRevision,
      ),
  );
}
