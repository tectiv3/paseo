import { randomUUID } from "node:crypto";

export interface AgentBackgroundWorkInput {
  id: string;
  /** Provider-neutral kind; consumers treat unknown kinds as other work. */
  kind: string;
  description: string | null;
  command?: string;
  canStop?: boolean;
}

export interface AgentBackgroundWorkItem extends AgentBackgroundWorkInput {
  startedAt: string;
  stopToken?: string;
}

export interface DaemonBackgroundWorkKey {
  agentId: string;
  namespace: "change-request-watch";
  id: string;
}

export interface DaemonBackgroundWorkInput extends DaemonBackgroundWorkKey {
  kind: string;
  description: string | null;
  startedAt: string;
  /** False for work that waits on a source instead of running a turn, such as a watch or a cron. */
  countsAsRunning?: boolean;
  stop: () => Promise<void>;
}

interface DaemonBackgroundWork {
  item: AgentBackgroundWorkItem;
  countsAsRunning: boolean;
  stop: DaemonBackgroundWorkInput["stop"];
}

const DAEMON_ID_PREFIX = "daemon:";

/** Daemon work is published item by item and outlives provider sessions. */
export function isDaemonBackgroundWorkItem(item: { id: string }): boolean {
  return item.id.startsWith(DAEMON_ID_PREFIX);
}

function daemonItemId({ namespace, id }: DaemonBackgroundWorkKey): string {
  return `${DAEMON_ID_PREFIX}${namespace}:${id}`;
}

/**
 * Live background work per agent. Providers report the whole list on every change, so `apply`
 * replaces it. `startedAt` is stamped the first time an id is seen and kept while it stays listed.
 * Nothing is persisted; providers determine when their live inventory is no longer available.
 */
export class AgentBackgroundWorkStore {
  private readonly items = new Map<string, AgentBackgroundWorkItem[]>();
  private readonly daemonItems = new Map<string, Map<string, DaemonBackgroundWork>>();

  apply(
    agentId: string,
    inputs: readonly AgentBackgroundWorkInput[],
    timestamp: string = new Date().toISOString(),
  ): AgentBackgroundWorkItem[] | null {
    const known = this.items.has(agentId);
    const previous = this.items.get(agentId) ?? [];
    const previousById = new Map(previous.map((item) => [item.id, item]));
    const seen = new Set<string>();
    const next: AgentBackgroundWorkItem[] = [];
    for (const input of inputs) {
      if (seen.has(input.id)) continue;
      seen.add(input.id);
      next.push({
        id: input.id,
        kind: input.kind,
        description: input.description,
        ...(input.command ? { command: input.command } : {}),
        ...(input.canStop
          ? { canStop: true, stopToken: previousById.get(input.id)?.stopToken ?? randomUUID() }
          : {}),
        startedAt: previousById.get(input.id)?.startedAt ?? timestamp,
      });
    }
    if (known && sameItems(previous, next)) return null;
    this.items.set(agentId, next);
    return this.list(agentId);
  }

  setDaemonBackgroundWork(input: DaemonBackgroundWorkInput): AgentBackgroundWorkItem[] | null {
    const { agentId, kind, description, startedAt, countsAsRunning = true, stop } = input;
    const id = daemonItemId(input);
    const daemonItems = this.daemonItems.get(agentId) ?? new Map<string, DaemonBackgroundWork>();
    const previous = daemonItems.get(id)?.item;
    const item: AgentBackgroundWorkItem = {
      id,
      kind,
      description,
      startedAt,
      canStop: true,
      stopToken: previous?.stopToken ?? randomUUID(),
    };
    const previousCountsAsRunning = daemonItems.get(id)?.countsAsRunning;
    daemonItems.set(id, { item, countsAsRunning, stop });
    this.daemonItems.set(agentId, daemonItems);
    return previous && previousCountsAsRunning === countsAsRunning && sameItems([previous], [item])
      ? null
      : this.list(agentId);
  }

  removeDaemonBackgroundWork(key: DaemonBackgroundWorkKey): AgentBackgroundWorkItem[] | null {
    const daemonItems = this.daemonItems.get(key.agentId);
    if (!daemonItems?.delete(daemonItemId(key))) return null;
    if (daemonItems.size === 0) this.daemonItems.delete(key.agentId);
    return this.list(key.agentId);
  }

  async stopDaemon(agentId: string, itemId: string, stopToken: string): Promise<void> {
    const work = this.daemonItems.get(agentId)?.get(itemId);
    if (!work || work.item.stopToken !== stopToken) {
      throw new Error("Background work is no longer available to stop");
    }
    await work.stop();
  }

  list(agentId: string): AgentBackgroundWorkItem[] {
    const items = [...(this.items.get(agentId) ?? [])];
    for (const { item } of this.daemonItems.get(agentId)?.values() ?? []) items.push(item);
    return items;
  }

  summary(agentId: string): { count: number; runningCount?: number } | undefined {
    const items = this.items.get(agentId);
    const daemonItems = this.daemonItems.get(agentId);
    if (!items && !daemonItems) return undefined;
    const count = (items?.length ?? 0) + (daemonItems?.size ?? 0);
    let runningCount = items?.length ?? 0;
    for (const work of daemonItems?.values() ?? []) {
      if (work.countsAsRunning) runningCount++;
    }
    return runningCount === count ? { count } : { count, runningCount };
  }

  clear(agentId: string): AgentBackgroundWorkItem[] | null {
    if (!this.items.delete(agentId)) return null;
    return this.list(agentId);
  }
}

function sameItems(
  left: readonly AgentBackgroundWorkItem[],
  right: readonly AgentBackgroundWorkItem[],
): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const other = right[index];
      return (
        item.id === other.id &&
        item.kind === other.kind &&
        item.description === other.description &&
        item.command === other.command &&
        item.canStop === other.canStop &&
        item.stopToken === other.stopToken &&
        item.startedAt === other.startedAt
      );
    })
  );
}
