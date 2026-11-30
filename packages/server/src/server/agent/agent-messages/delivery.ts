import {
  AgentTurnBusyError,
  type PromptDispatchDisposition,
  type PromptDispatchResult,
} from "../agent-prompt.js";
import { randomUUID } from "node:crypto";
import type { UploadedImage } from "@getpaseo/protocol/agent-types";
import type { AgentPromptInput, AgentPromptContentBlock } from "../agent-sdk-types.js";
import type { AgentActiveTurnBehavior } from "@getpaseo/protocol/messages";
import { envelopeMessage, prepareAgentMessage, type AgentPromptSource } from "./envelope.js";

interface Message {
  recipientId: string;
  messageId?: string;
  source?: AgentPromptSource;
  prompt: AgentPromptInput;
  uploadedImages?: readonly UploadedImage[];
  sessionMode?: string;
  unarchive?: boolean;
  clearPendingPermissions?: boolean;
  activeTurnBehavior?: AgentActiveTurnBehavior;
  beforeDispatch?: () => void;
  onDispatch?: (disposition: PromptDispatchDisposition) => void;
}
/** A prompt that does not wait its turn: a person's, or the daemon's own. */
interface DirectPrompt {
  recipientId: string;
  prompt: AgentPromptInput;
  uploadedImages?: readonly UploadedImage[];
  source?: AgentPromptSource;
  messageId?: string;
  sessionMode?: string;
  unarchive?: boolean;
}
/** The provider prompt a direct prompt became. Unchanged when nothing was queued. */
interface JoinedPrompt {
  prompt: AgentPromptInput;
  uploadedImages: readonly UploadedImage[];
  messageId?: string;
  sessionMode?: string;
  unarchive: boolean;
}
interface Receipt {
  status: "queued";
  messageId: string;
  dispatched: Promise<PromptDispatchDisposition>;
}
interface Admitted extends Message {
  sequence: number;
  state: "queued" | "claimed" | "withdrawn";
  outOfBandDeclined: boolean;
  receipt: Receipt;
  resolve(disposition: PromptDispatchDisposition): void;
  reject(error: unknown): void;
}
interface DispatchRequest {
  recipientId: string;
  messageIds: readonly string[];
  prompt: AgentPromptInput;
  uploadedImages: readonly UploadedImage[];
  activeTurnBehavior: "steer" | "interrupt";
  idleOnly: boolean;
  /** Claim this exact prompt at provider admission. A withdrawn message invalidates the batch. */
  admit(): boolean;
  sessionMode?: string;
  clearPendingPermissions: boolean;
  unarchive: boolean;
}
interface Dependencies {
  /** Includes admitted starts and provider turns, including compaction. */
  isRunning?: (recipientId: string) => boolean;
  hasPendingPermission?: (recipientId: string) => boolean;
  /** Notify when recipient state changes; admission still checks whether it is idle. */
  subscribe?: (listener: (recipientId: string) => void) => () => void;
  tryRunOutOfBand?(request: DispatchRequest, onAccepted: () => void): Promise<boolean>;
  dispatch(request: DispatchRequest): Promise<PromptDispatchDisposition>;
  onError(error: unknown, request: DispatchRequest): void;
  /** Return a cancellation function. Production uses the daemon's event loop. */
  schedule?: (delayMs: number, callback: () => void) => () => void;
}
export interface AgentMessageDelivery {
  enqueue(message: Message): Receipt;
  /**
   * Send a prompt that does not wait its turn. The messages admitted before it go ahead of it
   * in the same provider prompt, so none starts a turn of its own afterwards. A command travels
   * alone.
   */
  sendDirect<Result extends PromptDispatchResult>(
    direct: DirectPrompt,
    send: (joined: JoinedPrompt) => Promise<Result>,
  ): Promise<Result>;
  /** Remove matching messages that the queue still owns before dispatcher handoff. */
  withdrawPending(recipientId: string, matches: (source: AgentPromptSource) => boolean): number;
  /** Queued messages and provider dispatches still owned by this recipient. */
  hasPending(recipientId: string): boolean;
  /** Stop admission, flush pending messages, and await provider dispatch acknowledgments. */
  close(): Promise<void>;
  /** Completion waits include admitted messages, but return at permission checkpoints. */
  waitForDispatch(recipientId: string, signal: AbortSignal): Promise<void>;
}

/** A queued send waits for the turn to end; only an explicit interrupt replaces it. */
function dispatchBehavior(behavior: AgentActiveTurnBehavior | undefined): "steer" | "interrupt" {
  return behavior === "interrupt" ? "interrupt" : "steer";
}

function combine(prompts: AgentPromptInput[]): AgentPromptInput {
  return prompts.every((entry) => typeof entry === "string")
    ? prompts.join("\n\n")
    : prompts.flatMap((entry): AgentPromptContentBlock[] =>
        typeof entry === "string" ? [{ type: "text", text: entry }] : entry,
      );
}

function envelopeEntry(message: Admitted): AgentPromptInput {
  return envelopeMessage(message.prompt, message.source ?? null, message.receipt.messageId).prompt;
}

function formatBatch(messages: Admitted[]): AgentPromptInput {
  if (messages.length === 1) {
    const [message] = messages;
    return prepareAgentMessage(message!.prompt, message!.source, message!.receipt.messageId).prompt;
  }
  return combine(messages.map(envelopeEntry));
}

/**
 * Providers read a command from the raw start of the prompt: a slash and a name with no
 * second slash in it. A path such as `/tmp/build.log` is plain text.
 */
function isCommand(prompt: AgentPromptInput): boolean {
  const first = typeof prompt === "string" ? prompt : prompt[0];
  if (typeof first !== "string" && first?.type !== "text") return false;
  const text = typeof first === "string" ? first : first.text;
  return /^\/[^\s/]+(\s|$)/.test(text.trim());
}

/** Recipient-owned agent delivery. Human prompts never enter this module. */
export function createAgentMessageDelivery(dependencies: Dependencies): AgentMessageDelivery {
  const schedule =
    dependencies.schedule ??
    ((delayMs, callback) => {
      const timer = setTimeout(callback, delayMs);
      return () => clearTimeout(timer);
    });
  const pending = new Map<string, { messages: Admitted[]; ready: boolean; cancel(): void }>();
  const dispatching = new Map<string, Promise<void>>();
  const admitted = new Map<string, Set<Admitted>>();
  let sequence = 0;
  let closed = false;
  let closing: Promise<void> | undefined;

  const isWithdrawn = (message: Admitted): boolean => message.state === "withdrawn";

  function requestFor(recipientId: string, messages: Admitted[]): DispatchRequest {
    return {
      recipientId,
      idleOnly: !closed && dispatchBehavior(messages[0]!.activeTurnBehavior) !== "interrupt",
      admit() {
        if (messages.some(isWithdrawn)) return false;
        for (const message of messages) message.state = "claimed";
        return true;
      },
      messageIds: messages.map((message) => message.receipt.messageId),
      prompt: formatBatch(messages),
      uploadedImages: messages.flatMap((message) => message.uploadedImages ?? []),
      activeTurnBehavior: dispatchBehavior(messages[0]!.activeTurnBehavior),
      sessionMode: messages.find((message) => message.sessionMode)?.sessionMode,
      clearPendingPermissions: messages.some((message) => message.clearPendingPermissions),
      unarchive: messages.some((message) => message.unarchive !== false),
    };
  }

  function withdraw(message: Admitted): void {
    message.state = "withdrawn";
    message.reject(new DOMException("Agent message withdrawn", "AbortError"));
  }

  function withdrawPending(recipientId: string, matches: (message: Admitted) => boolean): number {
    let removed = 0;
    for (const message of admitted.get(recipientId) ?? []) {
      if (message.state !== "queued" || !matches(message)) continue;
      withdraw(message);
      removed++;
    }
    const entry = pending.get(recipientId);
    if (entry && removed) {
      entry.messages = entry.messages.filter((message) => !isWithdrawn(message));
      if (!entry.messages.length) {
        entry.cancel();
        pending.delete(recipientId);
      }
    }
    return removed;
  }

  function dispatch(recipientId: string, batch: Admitted[]): void {
    queueDispatch(recipientId, async () => {
      const messages = batch.filter((message) => message.state === "queued");
      if (!messages.length) return;
      const request = requestFor(recipientId, messages);
      try {
        for (const message of messages) message.beforeDispatch?.();
        let disposition: PromptDispatchDisposition;
        try {
          disposition = await dependencies.dispatch(request);
        } catch (error) {
          if (!(error instanceof AgentTurnBusyError) || !closed || messages.some(isWithdrawn))
            throw error;
          // Shutdown drains admitted messages before closing the recipients.
          disposition = await dependencies.dispatch({ ...request, idleOnly: false });
        }
        for (const message of messages) {
          message.state = "claimed";
          try {
            message.onDispatch?.(disposition);
          } catch (error) {
            dependencies.onError(error, request);
          }
          message.resolve(disposition);
        }
        return undefined;
      } catch (error) {
        if (messages.some(isWithdrawn)) {
          requeue(recipientId, messages);
          if (closed) flush(recipientId);
          return;
        }
        if (error instanceof AgentTurnBusyError && !closed) {
          requeue(recipientId, messages);
          return;
        }
        for (const message of messages) message.reject(error);
        dependencies.onError(error, request);
        throw error;
      }
    });
  }

  function queueDispatch(recipientId: string, operation: () => Promise<void>): void {
    const previous = dispatching.get(recipientId) ?? Promise.resolve();
    const dispatched = previous.catch(() => undefined).then(operation);
    dispatching.set(recipientId, dispatched);
    void dispatched
      .finally(() => {
        if (dispatching.get(recipientId) === dispatched) dispatching.delete(recipientId);
      })
      .catch(() => undefined);
  }

  function requeue(recipientId: string, messages: Admitted[]): void {
    const queued = messages.filter((message) => !isWithdrawn(message));
    if (!queued.length) return;
    for (const message of queued) message.state = "queued";
    const entry = pending.get(recipientId) ?? {
      messages: [],
      ready: true,
      cancel: () => {},
    };
    entry.cancel();
    entry.messages.push(...queued);
    entry.messages.sort((a, b) => a.sequence - b.sequence);
    entry.cancel = schedule(2000, () => flush(recipientId));
    pending.set(recipientId, entry);
  }

  function join(queued: Admitted[], direct: DirectPrompt): JoinedPrompt {
    if (!queued.length) {
      const own = prepareAgentMessage(direct.prompt, direct.source, direct.messageId);
      return {
        prompt: own.prompt,
        uploadedImages: direct.uploadedImages ?? [],
        messageId: own.messageId,
        sessionMode: direct.sessionMode,
        unarchive: direct.unarchive !== false,
      };
    }
    // Sharing a prompt with queued messages, each entry needs its own marker to stay a separate
    // row with its own identity.
    const own = envelopeMessage(direct.prompt, direct.source ?? null, direct.messageId);
    return {
      prompt: combine([...queued.map(envelopeEntry), own.prompt]),
      uploadedImages: [
        ...queued.flatMap((message) => message.uploadedImages ?? []),
        ...(direct.uploadedImages ?? []),
      ],
      messageId: own.messageId,
      sessionMode:
        direct.sessionMode ?? queued.findLast((message) => message.sessionMode)?.sessionMode,
      unarchive:
        direct.unarchive !== false || queued.some((message) => message.unarchive !== false),
    };
  }

  /** Messages that rode a direct prompt are delivered when the provider admits that prompt. */
  async function ride(riders: Admitted[], result: PromptDispatchResult): Promise<void> {
    if (!riders.length) return;
    const { recipientId } = riders[0]!;
    const started = result.disposition === "turn_started" ? result.started : undefined;
    if (started) {
      try {
        await started;
      } catch {
        // The provider rejected the prompt that carried them. They go again, in their place.
        requeue(recipientId, riders);
        return;
      }
    }
    for (const message of riders) {
      try {
        message.onDispatch?.(result.disposition);
      } catch (error) {
        dependencies.onError(error, requestFor(recipientId, [message]));
      }
      message.resolve(result.disposition);
    }
  }

  function flush(recipientId: string): void {
    const entry = pending.get(recipientId);
    if (!entry) return;
    entry.ready = true;
    entry.cancel();
    if (!closed && dependencies.isRunning?.(recipientId)) {
      const interrupts = entry.messages.filter(
        (message) => message.activeTurnBehavior === "interrupt",
      );
      entry.messages = entry.messages.filter(
        (message) => message.activeTurnBehavior !== "interrupt",
      );
      if (interrupts.length) dispatchGroups(recipientId, interrupts);
      if (entry.messages.length && dependencies.tryRunOutOfBand) {
        pending.delete(recipientId);
        offerOutOfBand(recipientId, entry.messages);
      } else if (entry.messages.length) {
        entry.cancel = schedule(2000, () => flush(recipientId));
      } else {
        pending.delete(recipientId);
      }
      return;
    }
    pending.delete(recipientId);
    dispatchGroups(recipientId, entry.messages);
  }

  function offerOutOfBand(recipientId: string, messages: Admitted[]): void {
    queueDispatch(recipientId, async () => {
      const waiting: Admitted[] = [];
      for (const message of messages) {
        if (isWithdrawn(message)) continue;
        if (
          message.outOfBandDeclined ||
          message.sessionMode !== undefined ||
          closed ||
          !dependencies.isRunning?.(recipientId)
        ) {
          waiting.push(message);
          continue;
        }
        const request = requestFor(recipientId, [message]);
        try {
          const accepted = await dependencies.tryRunOutOfBand!(request, () => {
            if (!request.admit()) throw new Error("Queued agent message was withdrawn");
            message.beforeDispatch?.();
          });
          if (!accepted) {
            message.outOfBandDeclined = true;
            waiting.push(message);
            continue;
          }
          message.state = "claimed";
          try {
            message.onDispatch?.("out_of_band");
          } catch (error) {
            dependencies.onError(error, request);
          }
          message.resolve("out_of_band");
        } catch (error) {
          if (isWithdrawn(message)) continue;
          message.reject(error);
          dependencies.onError(error, request);
        }
      }
      if (waiting.length) requeue(recipientId, waiting);
      if (closed || (pending.get(recipientId)?.ready && !dependencies.isRunning?.(recipientId)))
        flush(recipientId);
    });
  }

  function dispatchGroups(recipientId: string, messages: Admitted[]): void {
    const groups: Admitted[][] = [];
    let group: Admitted[] = [];
    let mode: string | undefined;
    for (const message of messages) {
      // Explicitly conflicting send options require separate, ordered dispatches.
      if (
        group.length &&
        (dispatchBehavior(message.activeTurnBehavior) !==
          dispatchBehavior(group[0]!.activeTurnBehavior) ||
          (mode && message.sessionMode && mode !== message.sessionMode))
      ) {
        groups.push(group);
        group = [];
        mode = undefined;
      }
      group.push(message);
      mode ??= message.sessionMode;
    }
    if (group.length) groups.push(group);
    let started = false;
    for (const batch of groups) {
      if (!closed && started && dispatchBehavior(batch[0]!.activeTurnBehavior) !== "interrupt") {
        requeue(recipientId, batch);
      } else {
        dispatch(recipientId, batch);
        started = true;
      }
    }
  }

  const unsubscribe = dependencies.subscribe?.((recipientId) => {
    if (pending.get(recipientId)?.ready && !dependencies.isRunning?.(recipientId))
      flush(recipientId);
  });

  return {
    withdrawPending: (recipientId, matches) =>
      withdrawPending(
        recipientId,
        (message) => message.source !== undefined && matches(message.source),
      ),
    hasPending: (recipientId) => pending.has(recipientId) || dispatching.has(recipientId),
    enqueue(message) {
      if (closed) throw new Error("Agent message delivery is closed");
      let resolve!: Admitted["resolve"];
      let reject!: Admitted["reject"];
      const dispatched = new Promise<PromptDispatchDisposition>((accepted, failed) => {
        resolve = accepted;
        reject = failed;
      });
      void dispatched.catch(() => undefined);
      const receipt: Receipt = {
        status: "queued",
        messageId: message.messageId ?? randomUUID(),
        dispatched,
      };
      const item: Admitted = {
        ...message,
        receipt,
        resolve,
        reject,
        sequence: sequence++,
        state: "queued",
        outOfBandDeclined: false,
      };
      const owned = admitted.get(message.recipientId) ?? new Set<Admitted>();
      owned.add(item);
      admitted.set(message.recipientId, owned);
      void dispatched
        .finally(() => {
          owned.delete(item);
          if (!owned.size) admitted.delete(message.recipientId);
        })
        .catch(() => undefined);
      const entry = pending.get(message.recipientId) ?? {
        messages: [],
        ready: false,
        cancel: () => {},
      };
      entry.cancel();
      entry.ready = false;
      entry.messages.push(item);
      entry.cancel = schedule(2000, () => flush(message.recipientId));
      pending.set(message.recipientId, entry);
      if (!message.source) {
        // A non-agent queued message skips the coalescing quiet window: it starts a turn now if
        // the recipient is idle, or waits for the running turn to end.
        entry.ready = true;
        flush(message.recipientId);
      }
      return receipt;
    },
    sendDirect(direct, send) {
      // Its place in line is decided now: what is queued goes with it, what comes later follows.
      const ahead =
        closed || isCommand(direct.prompt)
          ? []
          : [...(pending.get(direct.recipientId)?.messages ?? [])];
      return new Promise((resolve, reject) => {
        queueDispatch(direct.recipientId, async () => {
          const riders = ahead.filter((message) => message.state === "queued");
          for (const message of riders) message.state = "claimed";
          let result;
          try {
            for (const message of riders) message.beforeDispatch?.();
            result = await send(join(riders, direct));
          } catch (error) {
            requeue(direct.recipientId, riders);
            reject(error);
            return;
          }
          resolve(result);
          await ride(riders, result);
        });
      });
    },
    async waitForDispatch(recipientId, signal) {
      signal.throwIfAborted();
      const waiting = Array.from(admitted.get(recipientId) ?? [], (message) =>
        message.receipt.dispatched.catch((error) => {
          if (message.state !== "withdrawn") throw error;
          return undefined;
        }),
      );
      let unsubscribePermission: (() => void) | undefined;
      const permission = new Promise<void>((resolve) => {
        const check = () => {
          if (dependencies.hasPendingPermission?.(recipientId)) resolve();
        };
        unsubscribePermission = dependencies.subscribe?.((agentId) => {
          if (agentId === recipientId) check();
        });
        check();
      });
      let aborted!: () => void;
      const cancellation = new Promise<never>((_resolve, reject) => {
        aborted = () => reject(new DOMException("Wait aborted", "AbortError"));
        signal.addEventListener("abort", aborted, { once: true });
      });
      try {
        await Promise.race([
          Promise.all([dispatching.get(recipientId), ...waiting]),
          cancellation,
          permission,
        ]);
      } finally {
        signal.removeEventListener("abort", aborted);
        unsubscribePermission?.();
      }
    },
    close() {
      if (closing) return closing;
      closed = true;
      unsubscribe?.();
      for (const recipientId of pending.keys()) flush(recipientId);
      // Each failure is reported and rejects its receipts; shutdown still drains other recipients.
      closing = Promise.allSettled(
        [...admitted.values()].flatMap((owned) =>
          [...owned].map((message) => message.receipt.dispatched),
        ),
      ).then(() => undefined);
      return closing;
    },
  };
}
