/**
 * @vitest-environment jsdom
 */
import type {
  DaemonClient,
  ProviderSubagentControlPayload,
  ProviderSubagentListPayload,
} from "@getpaseo/client/internal/daemon-client";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { useMemo } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastApiProvider } from "@/contexts/toast-api-context";
import { i18n } from "@/i18n/i18next";
import { useSessionStore } from "@/stores/session-store";
import { providerSubagentKey, useProviderSubagentStore } from "./provider-store";
import { useProviderSubagentControl } from "./use-provider-subagent-control";

const SERVER_ID = "server-1";
const PARENT_ID = "parent-1";
const SUBAGENT_ID = "toolu_1";

const TARGET = {
  serverId: SERVER_ID,
  parentAgentId: PARENT_ID,
  subagentId: SUBAGENT_ID,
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
    subagentId: SUBAGENT_ID,
    action: "stop",
    ok: true,
    ...overrides,
  };
}

function listPayload(subagents: ProviderSubagentListPayload["subagents"]) {
  return {
    requestId: "request-2",
    parentAgentId: PARENT_ID,
    subagents,
    error: null,
  } satisfies ProviderSubagentListPayload;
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
  it("addresses the row id and blocks a second press until the reply lands", async () => {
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
      subagentId: SUBAGENT_ID,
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

  it("refreshes the list and shows a plain sentence when the row is gone", async () => {
    const listProviderSubagents = vi.fn(async () => listPayload([]));
    const controlProviderSubagent = vi.fn(async () =>
      controlPayload({
        ok: false,
        code: "subagent_missing",
        reason: "Provider subagent not found",
      }),
    );
    useSessionStore.getState().initializeSession(SERVER_ID, {
      controlProviderSubagent,
      listProviderSubagents,
    } as unknown as DaemonClient);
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
        capabilities: ["stop", "background"],
      },
    });
    const onError = vi.fn();
    const { result } = renderHook(() => useProviderSubagentControl(TARGET), {
      wrapper: makeWrapper(onError),
    });

    await act(async () => result.current.run("stop"));

    expect(listProviderSubagents).toHaveBeenCalledWith(PARENT_ID);
    expect(onError).toHaveBeenCalledWith(i18n.t("subagents.controlSubagentMissing"));
    // The provider's internal wording must never reach the user.
    expect(onError).not.toHaveBeenCalledWith("Provider subagent not found");
    await vi.waitFor(() => expect(useProviderSubagentStore.getState().descriptors.size).toBe(0));
  });

  it("shows a plain sentence when the row has no control id", async () => {
    seedClient(vi.fn(async () => controlPayload({ ok: false, code: "no_control_id" })));
    const onError = vi.fn();
    const { result } = renderHook(() => useProviderSubagentControl(TARGET), {
      wrapper: makeWrapper(onError),
    });

    await act(async () => result.current.run("stop"));

    expect(onError).toHaveBeenCalledWith(i18n.t("subagents.controlUnaddressable"));
  });

  it("shows a plain sentence when the provider exposes no control channel", async () => {
    seedClient(vi.fn(async () => controlPayload({ ok: false, code: "no_control_channel" })));
    const onError = vi.fn();
    const { result } = renderHook(() => useProviderSubagentControl(TARGET), {
      wrapper: makeWrapper(onError),
    });

    await act(async () => result.current.run("stop"));

    expect(onError).toHaveBeenCalledWith(i18n.t("subagents.controlChannelUnavailable"));
  });
});
