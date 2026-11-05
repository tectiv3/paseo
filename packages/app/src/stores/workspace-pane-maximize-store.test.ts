import { beforeEach, describe, expect, it } from "vitest";
import {
  selectMaximizedPaneId,
  useWorkspacePaneMaximizeStore,
} from "@/stores/workspace-pane-maximize-store";

function state() {
  return useWorkspacePaneMaximizeStore.getState();
}

describe("workspace pane maximize store", () => {
  beforeEach(() => {
    useWorkspacePaneMaximizeStore.setState({ maximizedPaneIdByWorkspace: {} });
  });

  it("toggles one pane per workspace and keeps workspaces apart", () => {
    state().togglePaneMaximized({ workspaceKey: "a", paneId: "left" });
    expect(selectMaximizedPaneId(state(), "a")).toBe("left");
    expect(selectMaximizedPaneId(state(), "b")).toBeNull();

    state().togglePaneMaximized({ workspaceKey: "b", paneId: "right" });
    expect(selectMaximizedPaneId(state(), "a")).toBe("left");
    expect(selectMaximizedPaneId(state(), "b")).toBe("right");
  });

  it("restores the same pane with a second toggle", () => {
    state().togglePaneMaximized({ workspaceKey: "a", paneId: "left" });
    state().togglePaneMaximized({ workspaceKey: "a", paneId: "left" });

    expect(selectMaximizedPaneId(state(), "a")).toBeNull();
    expect(state().maximizedPaneIdByWorkspace).toEqual({});
  });

  it("moves the maximize to a different pane instead of stacking", () => {
    state().togglePaneMaximized({ workspaceKey: "a", paneId: "left" });
    state().togglePaneMaximized({ workspaceKey: "a", paneId: "right" });

    expect(selectMaximizedPaneId(state(), "a")).toBe("right");
  });

  it("clears only the requested workspace", () => {
    state().togglePaneMaximized({ workspaceKey: "a", paneId: "left" });
    state().togglePaneMaximized({ workspaceKey: "b", paneId: "right" });

    state().clearPaneMaximized("a");

    expect(selectMaximizedPaneId(state(), "a")).toBeNull();
    expect(selectMaximizedPaneId(state(), "b")).toBe("right");
  });

  it("keeps the same state object when clearing an unknown workspace", () => {
    const before = state().maximizedPaneIdByWorkspace;
    state().clearPaneMaximized("missing");

    expect(state().maximizedPaneIdByWorkspace).toBe(before);
  });
});
