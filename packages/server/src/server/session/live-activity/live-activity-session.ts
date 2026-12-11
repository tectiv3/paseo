import type { SessionInboundMessage, SessionOutboundMessage } from "../../messages.js";

export const LIVE_ACTIVITY_REQUEST_TYPES = [
  "live_activity.register",
  "live_activity.unregister",
  "live_activity.configure",
  "live_activity.status",
  "bark.status",
  "bark.configure",
  "bark.preferences",
  "bark.test",
  "bark.clear",
  "schedule.notifications.read",
  "schedule.notifications.write",
] as const;

export type LiveActivityRequestType = (typeof LIVE_ACTIVITY_REQUEST_TYPES)[number];
export type LiveActivityRequest = Extract<SessionInboundMessage, { type: LiveActivityRequestType }>;

const requestTypes: ReadonlySet<string> = new Set(LIVE_ACTIVITY_REQUEST_TYPES);

export function isLiveActivityRequest(msg: SessionInboundMessage): msg is LiveActivityRequest {
  return requestTypes.has(msg.type);
}

export interface LiveActivityRpc {
  invoke(method: string, input: unknown): Promise<unknown>;
}

export interface LiveActivitySessionOptions {
  emit(message: SessionOutboundMessage): void;
  /** Absent when the host never built the engine; requests then fail like any other handler. */
  rpc?: LiveActivityRpc;
}

type PayloadOf<Type extends SessionOutboundMessage["type"]> =
  Extract<SessionOutboundMessage, { type: Type }> extends { payload: infer Payload }
    ? Payload
    : never;
type OutputOf<Type extends SessionOutboundMessage["type"]> = Omit<PayloadOf<Type>, "requestId">;

/**
 * The transport for daemon-owned live-activity/Bark/schedule RPCs. Each request keeps the plugin's
 * method name as its message type, and each response carries the method's output directly in
 * `payload` rather than nested under `output`.
 */
export class LiveActivitySession {
  constructor(private readonly options: LiveActivitySessionOptions) {}

  async handle(msg: LiveActivityRequest): Promise<void> {
    const rpc = this.options.rpc;
    if (!rpc) throw new Error("Live activity is unavailable");

    const { requestId, type, ...input } = msg;
    const output = await rpc.invoke(type, input);

    switch (type) {
      case "live_activity.register":
        this.options.emit({
          type: "live_activity.register.response",
          payload: {
            requestId,
            ...(output as OutputOf<"live_activity.register.response">),
          },
        });
        return;
      case "live_activity.unregister":
        this.options.emit({
          type: "live_activity.unregister.response",
          payload: {
            requestId,
            ...(output as OutputOf<"live_activity.unregister.response">),
          },
        });
        return;
      case "live_activity.configure":
        this.options.emit({
          type: "live_activity.configure.response",
          payload: {
            requestId,
            ...(output as OutputOf<"live_activity.configure.response">),
          },
        });
        return;
      case "live_activity.status":
        this.options.emit({
          type: "live_activity.status.response",
          payload: {
            requestId,
            ...(output as OutputOf<"live_activity.status.response">),
          },
        });
        return;
      case "bark.status":
        this.options.emit({
          type: "bark.status.response",
          payload: {
            requestId,
            ...(output as OutputOf<"bark.status.response">),
          },
        });
        return;
      case "bark.configure":
        this.options.emit({
          type: "bark.configure.response",
          payload: {
            requestId,
            ...(output as OutputOf<"bark.configure.response">),
          },
        });
        return;
      case "bark.preferences":
        this.options.emit({
          type: "bark.preferences.response",
          payload: {
            requestId,
            ...(output as OutputOf<"bark.preferences.response">),
          },
        });
        return;
      case "bark.test":
        this.options.emit({
          type: "bark.test.response",
          payload: {
            requestId,
            ...(output as OutputOf<"bark.test.response">),
          },
        });
        return;
      case "bark.clear":
        this.options.emit({
          type: "bark.clear.response",
          payload: {
            requestId,
            ...(output as OutputOf<"bark.clear.response">),
          },
        });
        return;
      case "schedule.notifications.read":
        this.options.emit({
          type: "schedule.notifications.read.response",
          payload: {
            requestId,
            ...(output as OutputOf<"schedule.notifications.read.response">),
          },
        });
        return;
      case "schedule.notifications.write":
        this.options.emit({
          type: "schedule.notifications.write.response",
          payload: {
            requestId,
            ...(output as OutputOf<"schedule.notifications.write.response">),
          },
        });
        return;
    }
  }
}
