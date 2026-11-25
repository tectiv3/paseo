import type { SessionOutboundMessage } from "@getpaseo/protocol/messages";
import { useCallback, useState } from "react";
import { useToast } from "@/contexts/toast-context";
import { i18n } from "@/i18n/i18next";
import { useSessionStore } from "@/stores/session-store";
import { toErrorMessage } from "@/utils/error-messages";
import {
  refreshProviderSubagents,
  useProviderSubagentStore,
  type ProviderSubagentCapability,
} from "./provider-store";

export interface ProviderSubagentControlTarget {
  serverId: string;
  parentAgentId: string;
  /** The row id the daemon stores and pushes. It never changes for the life of a row. */
  subagentId: string;
}

export interface ProviderSubagentControl {
  /** The action waiting on the daemon, or null. It holds the row's spinner and blocks a re-fire. */
  pendingAction: ProviderSubagentCapability | null;
  run: (action: ProviderSubagentCapability) => void;
}

type ProviderSubagentControlRefusalCode = NonNullable<
  Extract<
    SessionOutboundMessage,
    { type: "agent.provider_subagents.control.response" }
  >["payload"]["code"]
>;

/**
 * The daemon's own refusal codes, in the user's language. A provider refusal carries no code and
 * its sentence is written for a person, so it is shown verbatim instead.
 */
function refusalMessage(code: ProviderSubagentControlRefusalCode): string {
  switch (code) {
    case "subagent_missing":
      return i18n.t("subagents.controlSubagentMissing");
    case "no_control_id":
      return i18n.t("subagents.controlUnaddressable");
    case "no_control_channel":
      return i18n.t("subagents.controlChannelUnavailable");
  }
}

/**
 * One row's stop/background request. A successful reply is folded in through the same descriptor
 * merge the update feed uses — the daemon pushes an upsert before it answers — so whichever of the
 * two lands first, the row reaches the same status and capabilities. A refusal has nowhere else to
 * go, and its reason is the provider's own sentence, written for the person who pressed the button.
 */
export function useProviderSubagentControl(
  target: ProviderSubagentControlTarget,
): ProviderSubagentControl {
  const toast = useToast();
  const [pendingAction, setPendingAction] = useState<ProviderSubagentCapability | null>(null);
  const { serverId, parentAgentId, subagentId } = target;

  const run = useCallback(
    (action: ProviderSubagentCapability) => {
      if (pendingAction) return;
      const client = useSessionStore.getState().sessions[serverId]?.client;
      if (!client) {
        toast.error(i18n.t("workspaceSetup.errors.hostDisconnected"));
        return;
      }
      setPendingAction(action);
      void (async () => {
        try {
          const payload = await client.controlProviderSubagent({
            parentAgentId,
            subagentId,
            action,
          });
          if (!payload.ok) {
            // The row the button belonged to is gone, so the stored list is what is stale.
            if (payload.code === "subagent_missing") {
              void refreshProviderSubagents(client, serverId, parentAgentId).catch(() => undefined);
            }
            toast.error(
              payload.code
                ? refusalMessage(payload.code)
                : (payload.reason ?? i18n.t("subagents.controlFailed")),
            );
            return;
          }
          useProviderSubagentStore.getState().applyControlResult(serverId, {
            parentAgentId,
            subagentId,
            status: payload.status,
            capabilities: payload.capabilities,
          });
        } catch (error) {
          toast.error(toErrorMessage(error));
        } finally {
          setPendingAction(null);
        }
      })();
    },
    [parentAgentId, pendingAction, serverId, subagentId, toast],
  );

  return { pendingAction, run };
}
