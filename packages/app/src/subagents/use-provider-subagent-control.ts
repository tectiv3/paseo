import { useCallback, useState } from "react";
import { useToast } from "@/contexts/toast-context";
import { i18n } from "@/i18n/i18next";
import { useSessionStore } from "@/stores/session-store";
import { toErrorMessage } from "@/utils/error-messages";
import { useProviderSubagentStore, type ProviderSubagentCapability } from "./provider-store";

export interface ProviderSubagentControlTarget {
  serverId: string;
  parentAgentId: string;
  /** The descriptor id, which keys the stored row. */
  subagentId: string;
  /** The provider's own run id. Requests address this, never the descriptor id. */
  controlId: string;
}

export interface ProviderSubagentControl {
  /** The action waiting on the daemon, or null. It holds the row's spinner and blocks a re-fire. */
  pendingAction: ProviderSubagentCapability | null;
  run: (action: ProviderSubagentCapability) => void;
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
  const { serverId, parentAgentId, subagentId, controlId } = target;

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
            subagentId: controlId,
            action,
          });
          if (!payload.ok) {
            toast.error(payload.reason ?? i18n.t("subagents.controlFailed"));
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
    [controlId, parentAgentId, pendingAction, serverId, subagentId, toast],
  );

  return { pendingAction, run };
}
