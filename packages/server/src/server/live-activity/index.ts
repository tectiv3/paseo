// The live-activity engine, ported from the live-activity plugin's server/engine.ts (MIT, Gavin Guo).
// The plugin got state changes from seven hooks and read a session list over the plugin SDK; here the
// daemon hands state changes in through `handleAttention` (the attention sink in websocket-server) and
// the daemon's own schedule module, and reads its own agent registry. There is no presence tracking:
// the daemon's notification plan already decided `shouldPush` when it called the sink.
import { ApnsClient, validateKey, type ApnsKey, type ApnsKeys } from "./apns-client.js";
import { BarkDelivery } from "./bark.js";
import {
  applyRegister,
  applyResult,
  decide,
  isDeadToken,
  newDevice,
  settleIdle,
  type Device,
  type DeviceRegistration,
  type Environment,
  type PushResult,
} from "./decide.js";
import { DeviceStore } from "./device-store.js";
import { loadKeys, saveKeys } from "./keys.js";
import { hostDataFor, type LocalSnapshot } from "./local-source.js";
import { ALERT_MAX_AGE_MS, alertTargets, alertsEnabled, buildAlertPayload } from "./notify.js";
import { liveActivityDir } from "./paths.js";
import {
  ScheduleNotifications,
  type ScheduleResultPayload,
  type ScheduleSource,
} from "./schedule-notifications.js";
import { buildState } from "./summary.js";
import type { HostData } from "./summary.js";

const DEBOUNCE_MS = 1500;
const TICK_MS = 60_000;
const SCHEDULE_POLL_MS = 15_000;

/** The daemon's `agent_attention_required` decision, handed to the sink after the push plan is computed. */
export interface LiveActivityAttentionEvent {
  serverId: string;
  agentId: string;
  reason: "finished" | "error" | "permission";
  timestamp: string;
  /** Which event source reported it; the daemon has one in-process source per host. */
  subscriptionId: string;
  /** The notification plan's verdict. Authoritative: it already accounts for every connected client. */
  shouldPush: boolean;
  permissionRequestId?: string;
  notification: { title: string; body: string };
}

export interface ApnsTransport {
  setKeys(keys: ApnsKeys): void;
  readonly configured: boolean;
  configuredFor(env: Environment): boolean;
  send(
    env: Environment,
    deviceToken: string,
    topic: string,
    priority: number,
    payload: unknown,
    opts?: { pushType?: "liveactivity" | "alert"; collapseId?: string },
  ): Promise<PushResult>;
  close(): void;
}

export interface LiveActivityDeps {
  serverId: string;
  /** State directory; defaults to the plugin's `<PASEO_HOME>/live-activity`. */
  dir?: string;
  readSnapshot(): Promise<LocalSnapshot>;
  /** The daemon's own schedule record, or null when it no longer exists. */
  readSchedule(id: string): Promise<ScheduleSource | null>;
  /** `liveActivity.enabled`, read per push so a config change applies without a restart. */
  readEnabled(): boolean;
  /** `liveActivity.notifyOnFinish`: false drops the ordinary "finished" notification. */
  readNotifyOnFinish(): boolean;
  logger?: (line: string) => void;
  now?: () => number;
  tickMs?: number;
  schedulePollMs?: number;
  deviceStore?: DeviceStore;
  apns?: ApnsTransport;
  bark?: BarkDelivery;
  scheduleNotifications?: ScheduleNotifications;
}

export interface LiveActivityStatus {
  configured: boolean;
  teamId: string | null;
  keyId: string | null;
  keys: {
    development: { teamId: string; keyId: string } | null;
    production: { teamId: string; keyId: string } | null;
  };
  devices: number;
  lastPush: { at: number; ok: boolean; status: number | null; reason: string | null } | null;
}

const short = (token: string) => `${token.slice(0, 8)}…`;

export class LiveActivity {
  private readonly dir: string;
  private readonly store: DeviceStore;
  private readonly apns: ApnsTransport;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly readEnabled: () => boolean;
  private readonly readNotifyOnFinish: () => boolean;
  private readonly tickMs: number;
  private readonly schedulePollMs: number;
  private readonly readSnapshot: () => Promise<LocalSnapshot>;
  private devices = new Map<string, Device>();
  private keys: ApnsKeys = {};
  private snapshot: LocalSnapshot = { agents: new Map(), workspaces: new Map() };
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private tick: ReturnType<typeof setInterval> | null = null;
  private scheduleTick: ReturnType<typeof setInterval> | null = null;
  private chain: Promise<void> = Promise.resolve();
  /** Ordinary notifications queue separately so they never block the activity evaluation. */
  private alertChain: Promise<void> = Promise.resolve();
  /** Already-queued notifications (`serverId:agentId:reason:permissionRequestId:timestamp` → queued at). */
  private alerted = new Map<string, number>();
  /** Device-record writes are serialized so the last write always carries the newest state. */
  private saving: Promise<void> = Promise.resolve();
  /** Environments already warned about a missing key, so the log is not repeated. */
  private warnedUnconfigured = new Set<Environment>();
  private disposed = false;
  lastPush: { at: number; ok: boolean; status: number | null; reason: string | null } | null = null;
  readonly scheduleNotifications: ScheduleNotifications;
  readonly bark: BarkDelivery;
  readonly serverId: string;
  readonly ready: Promise<void>;

  constructor(deps: LiveActivityDeps) {
    this.serverId = deps.serverId;
    this.dir = deps.dir ?? liveActivityDir();
    this.store = deps.deviceStore ?? new DeviceStore(this.dir);
    this.apns = deps.apns ?? new ApnsClient();
    this.bark = deps.bark ?? new BarkDelivery(this.dir);
    this.now = deps.now ?? Date.now;
    this.log = deps.logger ?? ((line) => console.log(`live-activity: ${line}`));
    this.readEnabled = deps.readEnabled;
    this.readNotifyOnFinish = deps.readNotifyOnFinish;
    this.tickMs = deps.tickMs ?? TICK_MS;
    this.schedulePollMs = deps.schedulePollMs ?? SCHEDULE_POLL_MS;
    this.readSnapshot = deps.readSnapshot;
    this.scheduleNotifications =
      deps.scheduleNotifications ??
      new ScheduleNotifications(
        this.dir,
        {
          targets: (serverId) => {
            if (this.disposed) return [];
            const bark = this.bark.targetFor(serverId);
            // One selected transport for task results; do not notify the same phone through both Bark
            // and the app's APNs registration.
            return bark
              ? [bark]
              : alertTargets(this.devices.values(), serverId)
                  .filter(({ device }) => this.alertsFor(device.deviceId))
                  .map(({ device }) => device.deviceId);
          },
          availableSince: (target) => this.bark.availableSince(target),
          send: (deviceId, payload, collapseId) =>
            deviceId.startsWith("bark:")
              ? this.bark.sendResult(deviceId, payload, collapseId)
              : this.sendScheduleResult(deviceId, payload, collapseId),
        },
        deps.readSchedule,
        this.now,
        this.log,
      );
    this.ready = this.load().then(() => this.startTimers());
  }

  private startTimers(): void {
    if (this.disposed) return;
    this.tick = setInterval(() => void this.evaluateAll(), this.tickMs);
    this.tick.unref?.();
    const poll = () => {
      void this.scheduleNotifications
        .poll()
        .catch(() => this.log("计划任务通知检查失败，将稍后重试"));
    };
    this.scheduleTick = setInterval(poll, this.schedulePollMs);
    this.scheduleTick.unref?.();
    poll();
  }

  private async load() {
    try {
      await this.bark.ready;
      if (this.bark.loadError) this.log(this.bark.loadError);
    } catch (error) {
      this.log(`读取 Bark 配置失败：${(error as Error).message}`);
    }
    try {
      for (const device of await this.store.loadDevices())
        this.devices.set(device.deviceId, device);
    } catch (error) {
      this.log(`读取设备记录失败：${(error as Error).message}`);
    }
    try {
      this.keys = await loadKeys(this.dir);
      this.apns.setKeys(this.keys);
    } catch {
      this.log("读取 APNs 密钥失败，按未配置处理");
    }
  }

  get configured() {
    return this.apns.configured;
  }

  get deviceCount() {
    return this.devices.size;
  }

  configuredFor(env: Environment) {
    return this.apns.configuredFor(env);
  }

  get keyInfo() {
    const brief = (k?: ApnsKey) => (k ? { teamId: k.teamId, keyId: k.keyId } : null);
    const first = this.keys.development ?? this.keys.production;
    return {
      teamId: first?.teamId ?? null,
      keyId: first?.keyId ?? null,
      keys: { development: brief(this.keys.development), production: brief(this.keys.production) },
    };
  }

  status(): LiveActivityStatus {
    return {
      configured: this.configured,
      ...this.keyInfo,
      devices: this.deviceCount,
      lastPush: this.lastPush,
    };
  }

  /** The attention sink: the daemon's notification plan says this event is worth alerting about. */
  handleAttention(event: LiveActivityAttentionEvent): void {
    if (this.disposed) return;
    // The agent state behind this event just changed, so the activity summary is stale too.
    this.schedule();
    this.notify(event);
  }

  /** State may have changed: recompute after 1.5 s so a burst of events costs one evaluation. */
  schedule(): void {
    if (this.disposed) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      void this.evaluateAll();
    }, DEBOUNCE_MS);
    this.debounce.unref?.();
  }

  evaluateAll(): Promise<void> {
    return this.enqueue(async () => {
      await this.refreshSnapshot();
      for (const device of this.devices.values()) await this.evaluate(device);
    });
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.chain = this.chain
      .then(task)
      .catch((error) => this.log(`处理出错：${(error as Error).message}`));
    return this.chain;
  }

  private async refreshSnapshot(): Promise<void> {
    this.snapshot = await this.readSnapshot();
  }

  private hostsFor(device: Device): HostData[] {
    return device.hosts.map((host) => hostDataFor(host, this.serverId, this.snapshot));
  }

  private async evaluate(device: Device) {
    if (this.disposed || this.devices.get(device.deviceId) !== device) return;
    const hosts = this.hostsFor(device);
    // Do not end an activity just because this daemon has no data for the device's other hosts.
    if (!hosts.some((host) => host.agents)) return;
    const now = this.now();
    const state = buildState(hosts, now / 1000);
    if (settleIdle(device, state, now)) await this.persist();
    const steps = decide(device, state, now);
    if (!steps.length) return;
    if (!this.readEnabled()) return;
    if (!this.apns.configuredFor(device.environment)) {
      this.warnUnconfigured(device.environment);
      return;
    }
    let dirty = false;
    for (const step of steps) {
      const result = await this.apns.send(
        device.environment,
        step.token,
        device.bundleId,
        step.priority,
        step.payload,
      );
      const at = this.now();
      this.lastPush = { at, ok: result.ok, status: result.status, reason: result.reason };
      this.log(
        `${step.kind} → ${step.tokenKind === "activity" ? "activity" : "push-to-start"} ${short(step.token)}（设备 ${device.deviceId.slice(0, 8)}，优先级 ${step.priority}）：` +
          (result.ok ? "成功" : `失败 ${result.status ?? "-"} ${result.reason ?? ""}`),
      );
      dirty = applyResult(device, step, result, at) || dirty;
      if (!result.ok) break;
    }
    if (dirty) await this.persist();
  }

  private persist(): Promise<void> {
    const write = this.saving.then(() => this.store.flushDevices());
    this.saving = write.catch(() => {});
    return write.catch((error) => this.log(`保存设备记录失败：${(error as Error).message}`));
  }

  /** A new attention timestamp for this host: alert the relevant devices once, whatever the event source. */
  private notify(event: LiveActivityAttentionEvent) {
    if (this.disposed) return;
    const now = this.now();
    const key = `${event.serverId}:${event.agentId}:${event.reason}:${event.permissionRequestId ?? ""}:${event.timestamp}`;
    if (this.alerted.has(key)) return;
    for (const [k, at] of this.alerted) if (now - at > 2 * ALERT_MAX_AGE_MS) this.alerted.delete(k);
    this.alerted.set(key, now);
    this.alertChain = this.alertChain
      .then(() => this.sendAlerts(event))
      .catch((error) => this.log(`发送通知出错：${(error as Error).message}`));
  }

  private notificationContext(agentId: string) {
    const agent = this.snapshot.agents.get(agentId);
    return agent ? { agent, workspaces: this.snapshot.workspaces } : null;
  }

  private async resolveNotificationContext(agentId: string) {
    const cached = this.notificationContext(agentId);
    if (cached) return cached;
    await this.refreshSnapshot();
    return this.notificationContext(agentId);
  }

  private async sendAlerts(event: LiveActivityAttentionEvent) {
    if (this.disposed || !this.readEnabled()) return;
    if (event.reason === "finished" && this.bark.completionTargetFor(event.serverId)) {
      await this.sendBarkCompletion(event);
      return;
    }
    if (event.shouldPush !== true || event.reason === "error") return;
    if (event.reason === "finished" && !this.readNotifyOnFinish()) return;
    await this.sendAlertPushes(event);
  }

  /** Bark completion: an explicit phone subscription, independent of which desktop is active. */
  private async sendBarkCompletion(event: LiveActivityAttentionEvent): Promise<void> {
    const barkTarget = this.bark.completionTargetFor(event.serverId);
    const context = await this.resolveNotificationContext(event.agentId);
    if (this.disposed || !barkTarget) return;
    if (!context) {
      this.log("会话完成通知暂未发送：无法读取会话信息");
      return;
    }
    const labels = context.agent.labels;
    // Scheduled runs have their own result notification, including failures before agent creation.
    // Child agents should notify through their parent.
    if (
      labels["paseo.schedule-id"] ||
      labels["paseo.schedule-run"] ||
      labels["paseo.parent-agent-id"]
    ) {
      return;
    }
    const title = buildAlertPayload({
      serverId: event.serverId,
      hostLabel: "",
      ...context,
      reason: "finished",
    }).aps.alert.title;
    const ok = await this.bark.sendCompletion(barkTarget, event.serverId, {
      ...event,
      notification: { ...event.notification, title },
    });
    this.log(`Bark 会话完成通知：${ok ? "成功" : "未发送或发送失败"}`);
  }

  private async sendAlertPushes(event: LiveActivityAttentionEvent): Promise<void> {
    const { serverId, agentId, reason } = event;
    for (const { device, hostLabel } of alertTargets(this.devices.values(), serverId)) {
      if (this.disposed) return;
      const token = device.alertToken;
      if (!token) continue;
      if (!this.apns.configuredFor(device.environment)) {
        this.warnUnconfigured(device.environment);
        continue;
      }
      const payload = this.alertPayload(event, hostLabel);
      const result = await this.apns.send(device.environment, token, device.bundleId, 10, payload, {
        pushType: "alert",
        collapseId: agentId,
      });
      this.lastPush = {
        at: this.now(),
        ok: result.ok,
        status: result.status,
        reason: result.reason,
      };
      this.log(
        `通知（${reason}）→ alert ${short(token)}（设备 ${device.deviceId.slice(0, 8)}）：` +
          (result.ok ? "成功" : `失败 ${result.status ?? "-"} ${result.reason ?? ""}`),
      );
      // A dead token clears only alertToken; the app may have registered a new one during the push.
      // Other failures are not retried.
      if (!result.ok && isDeadToken(result.status, result.reason) && device.alertToken === token) {
        device.alertToken = null;
        await this.persist();
      }
    }
  }

  private alertPayload(event: LiveActivityAttentionEvent, hostLabel: string) {
    const { serverId, agentId, reason } = event;
    const payload = {
      aps: {
        alert: event.notification,
        sound: "default",
        category: reason === "permission" ? "paseo.permission" : "paseo.finished",
        "thread-id": `${serverId}:${agentId}`,
      },
      serverId,
      agentId,
      reason,
      ...(reason === "permission" && event.permissionRequestId
        ? { requestId: event.permissionRequestId }
        : {}),
    };
    // Keep the workspace title from the event's own snapshot, so a later fetch cannot drift into the
    // next turn's state.
    const context = this.notificationContext(agentId);
    if (context) {
      payload.aps.alert = {
        ...event.notification,
        title: buildAlertPayload({
          serverId,
          hostLabel,
          ...context,
          reason,
          requestId: event.permissionRequestId,
        }).aps.alert.title,
      };
    }
    return payload;
  }

  private warnUnconfigured(environment: Environment): void {
    if (!this.warnedUnconfigured.has(environment)) {
      this.log(`未配置 ${environment} 环境的 APNs 密钥，不给这类设备推送（App 设置里配置后生效）`);
    }
    this.warnedUnconfigured.add(environment);
  }

  private async sendScheduleResult(
    deviceId: string,
    payload: ScheduleResultPayload,
    collapseId: string,
  ): Promise<boolean> {
    const device = this.devices.get(deviceId);
    if (
      this.disposed ||
      !this.readEnabled() ||
      !device ||
      !this.alertsFor(deviceId) ||
      !device.hosts.some((h) => h.serverId === payload.serverId)
    ) {
      return false;
    }
    const token = device.alertToken!;
    // A per-schedule opt-in: unlike ordinary completion notifications it is not suppressed when a Mac
    // is active or the run's agent was archived.
    const result = await this.apns.send(device.environment, token, device.bundleId, 10, payload, {
      pushType: "alert",
      collapseId,
    });
    this.lastPush = { at: this.now(), ok: result.ok, status: result.status, reason: result.reason };
    if (!result.ok && isDeadToken(result.status, result.reason) && device.alertToken === token) {
      device.alertToken = null;
      await this.persist();
    }
    this.log(`计划任务结果通知：${result.ok ? "成功" : `失败 ${result.status ?? "-"}，等待重试`}`);
    return result.ok;
  }

  /** What register returns as `alerts`: whether this device gets ordinary notifications at all. */
  alertsFor(deviceId: string): boolean {
    const device = this.devices.get(deviceId);
    return !!device && alertsEnabled(device, (env) => this.apns.configuredFor(env));
  }

  async register(input: DeviceRegistration): Promise<void> {
    await this.ready;
    const now = this.now();
    const old = this.devices.get(input.deviceId);
    // Mutate the existing record in place: an in-flight push writes back to the same object.
    const device = applyRegister(old ?? newDevice(input), input, now);
    this.devices.set(device.deviceId, device);
    await this.persist();
    this.log(
      `设备 ${device.deviceId.slice(0, 8)} 已登记（${device.environment}，机器 ${device.hosts.length} 台，` +
        `activity ${device.activityToken ? short(device.activityToken) : "无"}，push-to-start ${device.pushToStartToken ? short(device.pushToStartToken) : "无"}，` +
        `alert ${device.alertToken ? short(device.alertToken) : "无"}）`,
    );
    // Push once against the current state; other hosts' data arrives from their own daemons.
    void this.evaluateAll();
  }

  async unregister(deviceId: string): Promise<boolean> {
    await this.ready;
    const existed = this.devices.delete(deviceId);
    if (existed) {
      await this.persist();
      this.log(`设备 ${deviceId.slice(0, 8)} 已移除`);
    }
    return existed;
  }

  /** environment omitted = the key covers both environments (older app clients). */
  async configure(input: ApnsKey & { environment?: Environment }): Promise<void> {
    await this.ready;
    const key = validateKey(input);
    const envs: Environment[] = input.environment
      ? [input.environment]
      : ["development", "production"];
    const next: ApnsKeys = { ...this.keys };
    for (const env of envs) next[env] = key;
    saveKeys(next, this.dir);
    this.keys = next;
    this.apns.setKeys(next);
    for (const env of envs) this.warnedUnconfigured.delete(env);
    this.log(`APNs 密钥已配置（Key ID ${key.keyId}，${envs.join(" + ")}）`);
    void this.evaluateAll();
  }

  dispose(): void {
    this.disposed = true;
    if (this.debounce) clearTimeout(this.debounce);
    if (this.tick) clearInterval(this.tick);
    if (this.scheduleTick) clearInterval(this.scheduleTick);
    this.apns.close();
  }
}

export function createLiveActivity(deps: LiveActivityDeps): LiveActivity {
  return new LiveActivity(deps);
}
