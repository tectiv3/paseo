import { expect, test, vi } from "vitest";
import pino from "pino";
import { createPaseoToolCatalog, type PaseoToolHostDependencies } from "./paseo-tools.js";
import type { ChangeRequestWatches } from "../change-request-watches/index.js";

const url = "https://github.com/owner/repo/pull/42";

function createCatalog(changeRequestWatches?: ChangeRequestWatches) {
  return createPaseoToolCatalog({
    callerAgentId: "agent-1",
    agentManager: {
      getAgent: () => ({ id: "agent-1" }),
      getPluginTools: () => [],
    } as unknown as PaseoToolHostDependencies["agentManager"],
    agentStorage: {} as PaseoToolHostDependencies["agentStorage"],
    providerSnapshotManager: {} as PaseoToolHostDependencies["providerSnapshotManager"],
    logger: pino({ enabled: false }),
    ...(changeRequestWatches ? { changeRequestWatches } : {}),
  });
}

function createWatches() {
  return {
    subscribe: vi.fn(async (agentId: string, input: string) => ({
      url: input,
      state: "open" as const,
      headSha: "abc",
      checksState: "pending" as const,
      checks: [],
      reviewDecision: null,
      subscribed: true,
      stale: false,
    })),
    unsubscribe: vi.fn(async (_agentId: string, input: string) => ({
      url: input,
      removed: true,
    })),
  } as unknown as ChangeRequestWatches;
}

test("registers the change request tools beside the existing catalog", () => {
  const without = [...createCatalog().tools.keys()];
  const catalog = createCatalog(createWatches());

  expect(without).not.toContain("subscribe_change_request");
  expect([...catalog.tools.keys()]).toEqual(
    expect.arrayContaining([...without, "subscribe_change_request", "unsubscribe_change_request"]),
  );
});

test("routes watch calls to the watches service for the calling agent", async () => {
  const watches = createWatches();
  const catalog = createCatalog(watches);

  const subscribed = await catalog.executeTool("subscribe_change_request", { url });
  expect(watches.subscribe).toHaveBeenCalledWith("agent-1", url);
  expect(subscribed.structuredContent).toMatchObject({ url, subscribed: true });

  const unsubscribed = await catalog.executeTool("unsubscribe_change_request", { url });
  expect(watches.unsubscribe).toHaveBeenCalledWith("agent-1", url);
  expect(unsubscribed.structuredContent).toEqual({ url, removed: true });
});
