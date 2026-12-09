// Ported from the live-activity plugin's server/schedule-notifications.ts (MIT, Gavin Guo).
// The only change from the plugin is the schedule lookup: the plugin read
// ~/.paseo/schedules/<id>.json directly; here the daemon's own ScheduleService supplies the record.
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { ensurePrivateFile, writePrivateFileAtomicSync } from "../private-files.js";
import { buildNotificationPreview } from "./preview.js";
import { clipChars } from "./summary.js";

const scheduleID = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/);

const preferenceSchema = z.object({
  serverId: z.string().min(1),
  enabled: z.boolean(),
  revision: z.string(),
  enabledAt: z.number(),
});
const deliverySchema = z.object({
  at: z.number(),
  sent: z.boolean(),
  attempts: z.number(),
  nextAttemptAt: z.number(),
});
const stateSchema = z.object({
  version: z.literal(1),
  preferences: z.record(scheduleID, preferenceSchema),
  deliveries: z.record(z.string(), deliverySchema),
});

/** The fields of a daemon schedule the result notifier reads. */
export interface ScheduleSource {
  id: string;
  name: string | null;
  prompt: string;
  target: { type: string; config?: { title?: string | null } };
  runs: readonly {
    id: string;
    status: "running" | "succeeded" | "failed";
    endedAt: string | null;
    agentId?: string | null;
    output?: string | null;
    error?: string | null;
  }[];
}

type Run = ScheduleSource["runs"][number];
type State = z.infer<typeof stateSchema>;

// Bounded recovery after transient network failures, without replaying old history.
export const RESULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function scheduleResultPayload(serverId: string, schedule: ScheduleSource, run: Run) {
  const failed = run.status === "failed";
  const name = clipChars(
    schedule.name?.trim() ||
      schedule.target.config?.title?.trim() ||
      schedule.prompt.trim() ||
      "计划任务",
    80,
  );
  return {
    aps: {
      alert: {
        title: `${failed ? "计划任务失败" : "计划任务完成"} · ${name}`,
        body:
          buildNotificationPreview(failed ? run.error : run.output) ??
          (failed ? "任务未能完成，点开查看运行记录。" : "任务已完成，点开查看运行结果。"),
      },
      sound: "default" as const,
      category: "paseo.schedule-result" as const,
      "thread-id": `${serverId}:schedule:${schedule.id}`,
    },
    reason: "schedule_result" as const,
    serverId,
    scheduleId: schedule.id,
    runId: run.id,
    ...(run.agentId ? { agentId: run.agentId } : {}),
  };
}
export type ScheduleResultPayload = ReturnType<typeof scheduleResultPayload>;

export interface ScheduleDelivery {
  targets(serverId: string): string[];
  availableSince?(target: string): number;
  send(deviceId: string, payload: ScheduleResultPayload, collapseId: string): Promise<boolean>;
}

export interface ScheduleNotificationsState {
  version: 1;
  enabled: boolean;
  revision: string;
  ready: boolean;
}

export class ScheduleNotifications {
  private state: State = { version: 1, preferences: {}, deliveries: {} };
  private loaded = false;
  private chain: Promise<unknown> = Promise.resolve();
  private readonly path: string;

  constructor(
    dir: string,
    private readonly delivery: ScheduleDelivery,
    /** Returns the daemon's schedule record, or null when it no longer exists. */
    private readonly readSchedule: (id: string) => Promise<ScheduleSource | null>,
    private readonly now = Date.now,
    private readonly log: (message: string) => void = () => {},
  ) {
    this.path = join(dir, "schedule-notifications.json");
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.chain.then(work);
    this.chain = result.catch(() => {});
    return result;
  }

  private async load() {
    if (this.loaded) return;
    try {
      const raw = await readFile(this.path, "utf8");
      ensurePrivateFile(this.path);
      this.state = stateSchema.parse(JSON.parse(raw));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    this.loaded = true;
  }

  private async persist(state = this.state) {
    writePrivateFileAtomicSync(this.path, JSON.stringify(state, null, 2) + "\n");
  }

  private snapshot(serverId: string, id?: string): ScheduleNotificationsState {
    const pref =
      id && Object.hasOwn(this.state.preferences, id) ? this.state.preferences[id] : undefined;
    if (pref && pref.serverId !== serverId)
      throw new Error("通知设置属于另一台主机，请重新配置推送。");
    return {
      version: 1,
      enabled: pref?.enabled ?? false,
      revision: pref?.revision ?? "missing",
      ready: this.delivery.targets(serverId).length > 0,
    };
  }

  read(serverId: string, id?: string): Promise<ScheduleNotificationsState> {
    return this.serial(async () => {
      await this.load();
      if (id !== undefined) scheduleID.parse(id);
      return this.snapshot(serverId, id);
    });
  }

  write(
    serverId: string,
    id: string,
    enabled: boolean,
    expectedRevision: string,
  ): Promise<ScheduleNotificationsState> {
    return this.serial(async () => {
      await this.load();
      scheduleID.parse(id);
      const current = this.snapshot(serverId, id);
      if (current.revision !== expectedRevision) {
        throw new Error("通知设置已在其他设备修改，请重新打开任务后再保存。");
      }
      if (enabled && !current.ready) {
        throw new Error("请先在任务所在主机配置手机推送，并在手机上开启通知。");
      }
      if (enabled) {
        const schedule = await this.readSchedule(id);
        if (!schedule || schedule.target.type !== "new-agent") {
          throw new Error("计划任务不存在或不支持结果通知。");
        }
      }
      if (enabled === current.enabled) return current;
      const next = structuredClone(this.state);
      next.preferences = {
        ...next.preferences,
        [id]: { serverId, enabled, revision: randomUUID(), enabledAt: this.now() },
      };
      await this.persist(next);
      this.state = next;
      return this.snapshot(serverId, id);
    });
  }

  poll(): Promise<void> {
    return this.serial(async () => {
      await this.load();
      const now = this.now();
      const dirty = this.pruneDeliveries(now);
      for (const [id, pref] of Object.entries(this.state.preferences)) {
        await this.pollPreference(id, pref, now);
      }
      if (dirty) await this.persist();
    });
  }

  private pruneDeliveries(now: number): boolean {
    let dirty = false;
    for (const [key, delivery] of Object.entries(this.state.deliveries)) {
      if (now - delivery.at > RESULT_MAX_AGE_MS) {
        delete this.state.deliveries[key];
        dirty = true;
      }
    }
    return dirty;
  }

  private async pollPreference(
    id: string,
    pref: State["preferences"][string],
    now: number,
  ): Promise<void> {
    if (!pref.enabled) return;
    const devices = this.delivery.targets(pref.serverId);
    if (!devices.length) return;
    let schedule: ScheduleSource | null;
    try {
      schedule = await this.readSchedule(id);
    } catch {
      this.log(`无法读取计划任务 ${id} 的运行记录，将稍后重试`);
      return;
    }
    if (!schedule || schedule.target.type !== "new-agent") return;
    for (const run of schedule.runs) {
      const at = Date.parse(run.endedAt ?? "");
      if (
        run.status === "running" ||
        !Number.isFinite(at) ||
        at <= pref.enabledAt ||
        at > now ||
        now - at > RESULT_MAX_AGE_MS
      ) {
        continue;
      }
      const collapseId = createHash("sha256")
        .update(JSON.stringify([pref.serverId, id, run.id]))
        .digest("hex");
      for (const deviceId of devices) {
        await this.deliver(pref.serverId, id, schedule, run, deviceId, collapseId, at, now);
      }
    }
  }

  private async deliver(
    serverId: string,
    scheduleId: string,
    schedule: ScheduleSource,
    run: Run,
    deviceId: string,
    collapseId: string,
    at: number,
    now: number,
  ): Promise<void> {
    // A newly configured destination must not receive older task history.
    if (at <= (this.delivery.availableSince?.(deviceId) ?? 0)) return;
    const key = JSON.stringify([serverId, scheduleId, run.id, deviceId]);
    const previous = this.state.deliveries[key];
    if (previous?.sent || (previous && previous.nextAttemptAt > now)) return;
    let sent = false;
    try {
      sent = await this.delivery.send(
        deviceId,
        scheduleResultPayload(serverId, schedule, run),
        collapseId,
      );
    } catch {
      /* Preserve retry state for transport errors as well as APNs errors. */
    }
    const attempts = (previous?.attempts ?? 0) + 1;
    this.state.deliveries[key] = {
      at,
      sent,
      attempts,
      nextAttemptAt: now + Math.min(60_000 * 2 ** Math.min(attempts - 1, 8), 30 * 60_000),
    };
    // Persist each delivery: another phone failing must not resend to phones already notified.
    await this.persist();
  }
}
