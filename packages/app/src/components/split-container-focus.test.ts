import { describe, expect, it } from "vitest";
import {
  hasMultipleVisiblePanes,
  removePaneFromSplitTree,
  resolveMaximizeTogglePaneId,
  resolveSplitContainerRoot,
  splitNodeContainsPane,
} from "@/components/split-container-focus";
import type { SplitNode } from "@/stores/workspace-layout-store";

const pane = (id: string): SplitNode => ({
  kind: "pane",
  pane: { id, tabIds: [], focusedTabId: null },
});
const hiddenPane = (id: string): SplitNode => ({
  kind: "pane",
  pane: { id, tabIds: [], focusedTabId: null, hidden: true },
});
const root: SplitNode = {
  kind: "group",
  group: {
    id: "root",
    direction: "horizontal",
    children: [pane("left"), pane("right")],
    sizes: [0.5, 0.5],
  },
};

describe("split focus root", () => {
  it("renders only the valid focused pane in focus mode", () => {
    expect(
      resolveSplitContainerRoot({ root, focusedPaneId: "right", focusModeEnabled: true }),
    ).toEqual({ root: pane("right"), usesFallbackStrip: false });
  });

  it("keeps the full tree and reserves the boundary strip when focus is missing", () => {
    expect(
      resolveSplitContainerRoot({ root, focusedPaneId: "missing", focusModeEnabled: true }),
    ).toEqual({ root, usesFallbackStrip: true });
  });

  it("keeps normal splits unclaimed", () => {
    expect(
      resolveSplitContainerRoot({ root, focusedPaneId: "right", focusModeEnabled: false }),
    ).toEqual({ root, usesFallbackStrip: false });
  });

  it("finds the maximized pane without replacing the rendered split tree", () => {
    expect(splitNodeContainsPane(root, "right")).toBe(true);
    expect(splitNodeContainsPane(root, "missing")).toBe(false);
    expect(
      resolveSplitContainerRoot({ root, focusedPaneId: "left", focusModeEnabled: false }),
    ).toEqual({ root, usesFallbackStrip: false });
  });

  it("offers pane maximize only when another pane is visible", () => {
    expect(hasMultipleVisiblePanes(root)).toBe(true);
    expect(hasMultipleVisiblePanes(pane("left"))).toBe(false);
    expect(
      hasMultipleVisiblePanes({
        ...root,
        group: { ...root.group, children: [pane("left"), hiddenPane("right")] },
      }),
    ).toBe(false);
  });
});

describe("maximize toggle target", () => {
  const rootWithExplorer: SplitNode = {
    kind: "group",
    group: {
      id: "shell",
      direction: "horizontal",
      children: [
        {
          kind: "group",
          group: {
            id: "main",
            direction: "horizontal",
            children: [pane("left"), pane("right")],
            sizes: [0.5, 0.5],
          },
        },
        pane("explorer"),
      ],
      sizes: [0.7, 0.3],
    },
  };

  it("targets the focused pane of the main tree", () => {
    expect(
      resolveMaximizeTogglePaneId({
        root: rootWithExplorer,
        focusedPaneId: "right",
        explorerPaneId: "explorer",
      }),
    ).toBe("right");
  });

  it("refuses the Explorer dock, the only pane, and an empty focus", () => {
    expect(
      resolveMaximizeTogglePaneId({
        root: rootWithExplorer,
        focusedPaneId: "explorer",
        explorerPaneId: "explorer",
      }),
    ).toBeNull();
    expect(
      resolveMaximizeTogglePaneId({
        root: rootWithExplorer,
        focusedPaneId: "left",
        explorerPaneId: null,
      }),
    ).toBe("left");
    expect(
      resolveMaximizeTogglePaneId({
        root: pane("left"),
        focusedPaneId: "left",
        explorerPaneId: null,
      }),
    ).toBeNull();
    expect(
      resolveMaximizeTogglePaneId({
        root: rootWithExplorer,
        focusedPaneId: null,
        explorerPaneId: "explorer",
      }),
    ).toBeNull();
  });

  it("drops one of two main panes down to a single pane", () => {
    expect(removePaneFromSplitTree(root, "right")).toEqual(pane("left"));
    expect(removePaneFromSplitTree(pane("left"), "left")).toBeNull();
    expect(removePaneFromSplitTree(root, null)).toBe(root);
  });
});
