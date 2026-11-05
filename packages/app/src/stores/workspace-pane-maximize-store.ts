import { create } from "zustand";

/**
 * Which pane of a workspace is projected over its siblings, keyed by workspace.
 *
 * This lives outside the layout store because maximizing is presentation: it changes what the
 * split tree shows, never the tree itself. It is also outside `SplitContainer` because three
 * surfaces drive it — the pane toolbar, the workspace header menu and the keyboard — and none of
 * them owns the others.
 */
interface WorkspacePaneMaximizeStoreState {
  maximizedPaneIdByWorkspace: Record<string, string>;
  togglePaneMaximized: (input: { workspaceKey: string; paneId: string }) => void;
  clearPaneMaximized: (workspaceKey: string) => void;
}

export const useWorkspacePaneMaximizeStore = create<WorkspacePaneMaximizeStoreState>((set) => ({
  maximizedPaneIdByWorkspace: {},
  togglePaneMaximized: ({ workspaceKey, paneId }) => {
    set((state) => {
      const { [workspaceKey]: current, ...rest } = state.maximizedPaneIdByWorkspace;
      if (current === paneId) {
        return { maximizedPaneIdByWorkspace: rest };
      }
      return { maximizedPaneIdByWorkspace: { ...rest, [workspaceKey]: paneId } };
    });
  },
  clearPaneMaximized: (workspaceKey) => {
    set((state) => {
      if (!(workspaceKey in state.maximizedPaneIdByWorkspace)) {
        return state;
      }
      const { [workspaceKey]: _removed, ...rest } = state.maximizedPaneIdByWorkspace;
      return { maximizedPaneIdByWorkspace: rest };
    });
  },
}));

export function selectMaximizedPaneId(
  state: Pick<WorkspacePaneMaximizeStoreState, "maximizedPaneIdByWorkspace">,
  workspaceKey: string,
): string | null {
  return state.maximizedPaneIdByWorkspace[workspaceKey] ?? null;
}
