import type { Logger } from "pino";
import type {
  AgentPermissionRequest,
  AgentPermissionResponse,
  AgentStreamEvent,
} from "../../../agent-sdk-types.js";
import type { PiAgentMessage } from "../rpc-types.js";
import type { ProviderSubagentInputEvent } from "../../../provider-subagents/store.js";
import { PiPermissionResponseError } from "../extension-ui-answer.js";
import { mapPiChildSession, PiChildSessionFollower } from "./child-session.js";
import type {
  PiExtension,
  PiExtensionCustomMapping,
  PiExtensionDialog,
  PiExtensionDialogMapping,
  PiExtensionSession,
  PiExtensionToolCall,
  PiExtensionToolMapping,
  PiExtensionUiReply,
} from "./contract.js";

export type PiExtensionOutput<T> = T & {
  events: AgentStreamEvent[];
  hydration: Promise<AgentStreamEvent[]>;
};
export type PiExtensionEventOutput = PiExtensionOutput<
  PiExtensionToolMapping | PiExtensionCustomMapping
>;

interface Session {
  id: string;
  adapter: PiExtensionSession;
}

interface Follower {
  reader: PiChildSessionFollower;
  /** Reads run in order so a final read cannot overtake a tick. */
  pending: Promise<void>;
}

export class PiExtensionHost {
  private readonly sessions: Session[] = [];
  private remainingHydrationBytes: number;
  private readonly followers = new Map<string, Follower>();
  /** Latest descriptor title per child: the agent name the subtitle leads with. */
  private readonly titles = new Map<string, string>();
  /** Children whose producer set its own subtitle, which generated stats must not overwrite. */
  private readonly authoredSubtitles = new Set<string>();
  /** Last subtitle generated per child, so a re-read file cannot restate it. */
  private readonly childSubtitles = new Map<string, string>();
  private onFollowEvent?: (event: AgentStreamEvent) => void;
  private followTimer?: ReturnType<typeof setInterval>;

  constructor(
    extensions: readonly PiExtension[],
    private readonly logger?: Pick<Logger, "warn">,
    hydrationByteBudget = Number.POSITIVE_INFINITY,
    private readonly readChildSession: (
      id: string,
      file: string,
      maxBytes?: number,
      agentName?: string,
    ) => Promise<ProviderSubagentInputEvent[]> = mapPiChildSession,
  ) {
    this.remainingHydrationBytes = hydrationByteBudget;
    for (const extension of extensions) {
      const adapter = this.safe(extension.id, "createSession", () => extension.createSession());
      if (adapter) this.sessions.push({ id: extension.id, adapter });
    }
  }

  /** Live sessions follow child files; replay hosts read each file once. */
  follow(onEvent: (event: AgentStreamEvent) => void): void {
    this.onFollowEvent = onEvent;
    this.followTimer ??= setInterval(() => {
      for (const [id, follower] of this.followers) void this.readFollower(id, follower);
    }, 250);
  }

  close(): void {
    if (this.followTimer) clearInterval(this.followTimer);
    this.followTimer = undefined;
    this.onFollowEvent = undefined;
    this.followers.clear();
  }

  private readFollower(id: string, follower: Follower): Promise<void> {
    follower.pending = follower.pending
      .then(async () => {
        const events = await follower.reader.readNew();
        for (const event of events) {
          const childEvent = this.mapChildEvent(id, event);
          if (childEvent) {
            this.onFollowEvent?.({ type: "provider_subagent", provider: "pi", event: childEvent });
          }
        }
        return undefined;
      })
      .catch((error) => {
        this.logger?.warn(
          { err: error, operation: "follow", childId: id },
          "Pi child follow failed",
        );
      });
    return follower.pending;
  }

  private safe<T>(id: string, operation: string, call: () => T): T | undefined {
    try {
      return call();
    } catch (error) {
      this.logger?.warn({ err: error, extensionId: id, operation }, "Pi extension adapter failed");
      return undefined;
    }
  }

  mapToolCall(call: PiExtensionToolCall): PiExtensionOutput<PiExtensionToolMapping> | undefined {
    for (const { id, adapter } of this.sessions) {
      const mapping = this.safe(id, "mapToolCall", () => adapter.mapToolCall?.(call));
      if (mapping) {
        const prepared = this.safe(id, "prepare", () => this.prepare(id, mapping));
        if (prepared) return prepared;
      }
    }
    return undefined;
  }

  mapCustomMessage(
    message: Extract<PiAgentMessage, { role: "custom" }>,
  ): PiExtensionOutput<PiExtensionCustomMapping> | undefined {
    for (const { id, adapter } of this.sessions) {
      const mapping = this.safe(id, "mapCustomMessage", () => adapter.mapCustomMessage?.(message));
      if (mapping) {
        const prepared = this.safe(id, "prepare", () => this.prepare(id, mapping));
        if (prepared) return prepared;
      }
    }
    return undefined;
  }

  mapRuntimeNotification(message: string): PiExtensionOutput<PiExtensionCustomMapping> | undefined {
    for (const { id, adapter } of this.sessions) {
      const mapping = this.safe(id, "mapRuntimeNotification", () =>
        adapter.mapRuntimeNotification?.(message),
      );
      if (mapping) {
        const prepared = this.safe(id, "prepare", () => this.prepare(id, mapping));
        if (prepared) return prepared;
      }
    }
    return undefined;
  }

  /** True when an extension's own timeline item already shows this echoed user message. */
  claimMirroredPrompt(text: string): boolean {
    for (const { id, adapter } of this.sessions) {
      if (this.safe(id, "claimMirroredPrompt", () => adapter.claimMirroredPrompt?.(text))) {
        return true;
      }
    }
    return false;
  }

  private prepare<T extends PiExtensionToolMapping | PiExtensionCustomMapping>(
    id: string,
    mapping: T,
  ): PiExtensionOutput<T> {
    this.notePresentation(mapping.subagents);
    const events: AgentStreamEvent[] = [
      ...("timeline" in mapping ? (mapping.timeline ?? []) : []).map(
        (item): AgentStreamEvent => ({ type: "timeline", provider: "pi", item }),
      ),
      ...(mapping.subagents ?? []).map(
        (event): AgentStreamEvent => ({ type: "provider_subagent", provider: "pi", event }),
      ),
    ];
    const hydration = (
      this.onFollowEvent ? this.followChildren(mapping) : this.readChildren(mapping)
    ).catch((error): AgentStreamEvent[] => {
      this.logger?.warn(
        { err: error, extensionId: id, operation: "hydrate" },
        "Pi extension adapter failed",
      );
      return [];
    });
    return { ...mapping, events, hydration };
  }

  /**
   * A producer-authored subtitle can be a human-attention signal ("Needs help"); generated stats
   * stay out of its way. Titles are the agent names those subtitles lead with.
   */
  private notePresentation(events: ProviderSubagentInputEvent[] | undefined): void {
    for (const event of events ?? []) {
      if (event.type !== "upsert") continue;
      const title = event.title?.trim();
      if (title) this.titles.set(event.id, title);
      if (event.subtitle === null) this.authoredSubtitles.delete(event.id);
      else if (event.subtitle?.trim()) this.authoredSubtitles.add(event.id);
    }
  }

  /**
   * One presentation rule for both read paths: a producer-authored subtitle wins, and a generated
   * subtitle is dropped when it repeats the last one emitted for that child.
   */
  private mapChildEvent(
    id: string,
    event: ProviderSubagentInputEvent,
  ): ProviderSubagentInputEvent | undefined {
    if (event.type !== "upsert") return event;
    if (this.authoredSubtitles.has(id)) return undefined;
    const subtitle = event.subtitle?.trim();
    if (!subtitle) return event;
    if (this.childSubtitles.get(id) === subtitle) return undefined;
    this.childSubtitles.set(id, subtitle);
    return event;
  }

  private async followChildren(
    mapping: PiExtensionToolMapping | PiExtensionCustomMapping,
  ): Promise<AgentStreamEvent[]> {
    for (const { id, file } of mapping.childSessions ?? []) {
      if (!this.followers.has(id)) {
        this.followers.set(id, {
          reader: new PiChildSessionFollower(id, file, undefined, {
            agentName: () => this.titles.get(id),
          }),
          pending: Promise.resolve(),
        });
      }
    }
    const finished = (mapping.subagents ?? []).flatMap((event) =>
      event.type === "upsert" && event.status && event.status !== "running" ? [event.id] : [],
    );
    // A removed row is superseded by the rows that replaced it, which own the child files from
    // here on: reading on would append timeline to an id no descriptor exists for.
    const removed = (mapping.subagents ?? []).flatMap((event) =>
      event.type === "remove" ? [event.id] : [],
    );
    const reads = [
      ...new Set([...(mapping.childSessions ?? []).map(({ id }) => id), ...finished]),
    ].flatMap((id) => {
      const follower = this.followers.get(id);
      return follower ? [this.readFollower(id, follower)] : [];
    });
    for (const id of finished) this.followers.delete(id);
    for (const id of removed) this.followers.delete(id);
    await Promise.all(reads);
    return [];
  }

  private async readChildren(
    mapping: PiExtensionToolMapping | PiExtensionCustomMapping,
  ): Promise<AgentStreamEvent[]> {
    const groups = await Promise.all(
      (mapping.childSessions ?? []).map(async ({ id, file }) => {
        const bytes = Math.min(this.remainingHydrationBytes, 2 * 1024 * 1024);
        if (bytes <= 0) return [];
        this.remainingHydrationBytes -= bytes;
        const events = await this.readChildSession(id, file, bytes, this.titles.get(id));
        return events.flatMap((raw): AgentStreamEvent[] => {
          const event = this.mapChildEvent(id, raw);
          return event ? [{ type: "provider_subagent", provider: "pi", event }] : [];
        });
      }),
    );
    return groups.flat();
  }

  onToolStart(call: PiExtensionToolCall, provider = "pi"): AgentPermissionRequest | undefined {
    let request: AgentPermissionRequest | undefined;
    for (const { id, adapter } of this.sessions) {
      const candidate = this.safe(id, "onToolStart", () => adapter.onToolStart?.(call, provider));
      request ??= candidate;
    }
    return request;
  }

  onToolEnd(call: PiExtensionToolCall): void {
    for (const { id, adapter } of this.sessions) {
      this.safe(id, "onToolEnd", () => adapter.onToolEnd?.(call));
    }
  }

  mapDialog(dialog: PiExtensionDialog, provider: string): PiExtensionDialogMapping | undefined {
    for (const { id, adapter } of this.sessions) {
      const mapping = this.safe(id, "mapDialog", () => adapter.mapDialog?.(dialog, provider));
      if (mapping) return mapping;
    }
    return undefined;
  }

  respondToPermission(
    request: AgentPermissionRequest,
    response: AgentPermissionResponse,
  ): PiExtensionUiReply | undefined {
    for (const { id, adapter } of this.sessions) {
      let mapped: PiExtensionUiReply | undefined;
      try {
        mapped = adapter.respondToPermission?.(request, response);
      } catch (error) {
        if (error instanceof PiPermissionResponseError) {
          throw error;
        }
        this.logger?.warn(
          { err: error, extensionId: id, operation: "respondToPermission" },
          "Pi extension adapter failed",
        );
        continue;
      }
      if (mapped) return mapped;
    }
    return undefined;
  }
}
