/**
 * @vitest-environment jsdom
 */
import type {
  DaemonClient,
  ProviderSubagentControlPayload,
} from "@getpaseo/client/internal/daemon-client";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { useMemo } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { useSessionStore } from "@/stores/session-store";
import { providerSubagentKey, useProviderSubagentStore } from "./provider-store";
import { useProviderSubagentControl } from "./use-provider-subagent-control";

const SERVER_ID = "server-1";
const PARENT_ID = "parent-1";
const SUBAGENT_ID = "toolu_1";
const CONTROL_ID = "run-1";

const TARGET = {
  serverId: SERVER_ID,
  parentAgentId: PARENT_ID,
  subagentId: SUBAGENT_ID,
  controlId: CONTROL_ID,
};

function makeWrapper(onError: (message: string) => void) {
  return function Wrapper({ children }: { children: ReactNode }) {
    const api = useMemo(
      () => ({ show: () => () => undefined, copied: () => undefined, error: onError }),
      [],
    );
    return <ToastApiProvider api={api}>{children}</ToastApiProvider>;
  };
}

function seedClient(controlProviderSubagent: DaemonClient["controlProviderSubagent"]): void {
  useSessionStore
    .getState()
    .initializeSession(SERVER_ID, { controlProviderSubagent } as unknown as DaemonClient);
  useProviderSubagentStore.getState().applyUpdate(SERVER_ID, {
    kind: "upsert",
    subagent: {
      id: SUBAGENT_ID,
      parentAgentId: PARENT_ID,
      provider: "pi",
      title: "worker",
      description: null,
      status: "running",
      createdAt: "2026-11-05T10:00:00.000Z",
      updatedAt: "2026-11-05T10:00:00.000Z",
      toolCallId: null,
      controlId: CONTROL_ID,
      capabilities: ["stop", "background"],
    },
  });
}

function controlPayload(
  overrides: Partial<ProviderSubagentControlPayload> = {},
): ProviderSubagentControlPayload {
  return {
    requestId: "request-1",
    parentAgentId: PARENT_ID,
    subagentId: CONTROL_ID,
    action: "stop",
    ok: true,
    ...overrides,
  };
}

afterEach(() => {
  useSessionStore.getState().clearSession(SERVER_ID);
  useProviderSubagentStore.setState({
    descriptors: new Map(),
    timelines: new Map(),
    hiddenFromTrack: new Set(),
    trackedParents: new Set(),
  });
});

describe("useProviderSubagentControl", () => {
  it("addresses the provider's control id and blocks a second press until the reply lands", async () => {
    let answer: (payload: ProviderSubagentControlPayload) => void = () => undefined;
    const controlProviderSubagent = vi.fn(
      () =>
        new Promise<ProviderSubagentControlPayload>((resolve) => {
          answer = resolve;
        }),
    );
    seedClient(controlProviderSubagent);
    const onError = vi.fn();
    const { result } = renderHook(() => useProviderSubagentControl(TARGET), {
      wrapper: makeWrapper(onError),
    });

    act(() => result.current.run("stop"));
    expect(controlProviderSubagent).toHaveBeenCalledWith({
      parentAgentId: PARENT_ID,
      subagentId: CONTROL_ID,
      action: "stop",
    });
    expect(result.current.pendingAction).toBe("stop");

    // A second press while the first is in flight must not reach the daemon.
    act(() => result.current.run("background"));
    expect(controlProviderSubagent).toHaveBeenCalledTimes(1);

    await act(async () => {
      answer(controlPayload({ status: "canceled", capabilities: [] }));
    });

    expect(result.current.pendingAction).toBeNull();
    expect(onError).not.toHaveBeenCalled();
    const stored = useProviderSubagentStore
      .getState()
      .descriptors.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID));
    expect(stored?.status).toBe("canceled");
    expect(stored?.capabilities).toEqual([]);
  });

  it("shows the daemon's own refusal reason, not a generic failure", async () => {
    const reason = "Cannot background run-1: the pi-subagents extension is not loaded";
    seedClient(vi.fn(async () => controlPayload({ ok: false, reason })));
    const onError = vi.fn();
    const { result } = renderHook(() => useProviderSubagentControl(TARGET), {
      wrapper: makeWrapper(onError),
    });

    await act(async () => result.current.run("background"));

    expect(onError).toHaveBeenCalledWith(reason);
    expect(result.current.pendingAction).toBeNull();
    expect(
      useProviderSubagentStore
        .getState()
        .descriptors.get(providerSubagentKey(SERVER_ID, PARENT_ID, SUBAGENT_ID))?.status,
    ).toBe("running");
  });
});
