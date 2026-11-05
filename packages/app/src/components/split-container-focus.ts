import type { SplitNode, SplitPane } from "@/stores/workspace-layout-store";

export function resolveSplitContainerRoot(input: {
  root: SplitNode;
  focusedPaneId: string | null;
  focusModeEnabled: boolean | undefined;
}): { root: SplitNode; usesFallbackStrip: boolean } {
  const isolatedPaneId = input.focusModeEnabled ? input.focusedPaneId : null;
  if (!isolatedPaneId) return { root: input.root, usesFallbackStrip: false };
  const isolatedPane = findPane(input.root, isolatedPaneId);
  if (!isolatedPane || isolatedPane.hidden === true) {
    return { root: input.root, usesFallbackStrip: Boolean(input.focusModeEnabled) };
  }
  return { root: { kind: "pane", pane: isolatedPane }, usesFallbackStrip: false };
}

/** Whether a split subtree contains the pane currently projected full-size. */
export function splitNodeContainsPane(node: SplitNode, paneId: string): boolean {
  if (node.kind === "pane") return node.pane.id === paneId;
  return node.group.children.some((child) => splitNodeContainsPane(child, paneId));
}

/** Whether a workspace pane has another visible pane it can be maximized over. */
export function hasMultipleVisiblePanes(node: SplitNode): boolean {
  let visiblePaneCount = 0;
  const visit = (current: SplitNode): void => {
    if (current.kind === "pane") {
      if (current.pane.hidden !== true) visiblePaneCount += 1;
      return;
    }
    for (const child of current.group.children) {
      visit(child);
      if (visiblePaneCount > 1) return;
    }
  };
  visit(node);
  return visiblePaneCount > 1;
}

/**
 * The split tree with one pane taken out, or `null` when nothing is left.
 *
 * The Explorer sidebar is a pane in the same tree, but it never takes part in maximizing or
 * focus mode, so every caller that reasons about "the panes" derives the tree without it first.
 */
export function removePaneFromSplitTree(node: SplitNode, paneId: string | null): SplitNode | null {
  if (!paneId) {
    return node;
  }
  if (node.kind === "pane") {
    return node.pane.id === paneId ? null : node;
  }

  const children = node.group.children.flatMap((child) => {
    const nextChild = removePaneFromSplitTree(child, paneId);
    return nextChild ? [nextChild] : [];
  });
  if (children.length === 0) {
    return null;
  }
  if (children.length === 1) {
    return children[0] ?? null;
  }
  return {
    kind: "group",
    group: {
      ...node.group,
      children,
      sizes: children.map(() => 1 / children.length),
    },
  };
}

/**
 * The pane a maximize toggle applies to, or `null` when the toggle has nothing to do.
 *
 * A pane can only be maximized when it is part of the main tree and has a sibling to cover. The
 * Explorer sidebar is excluded whatever its visibility: maximizing it would cover the workspace
 * the user asked to see. Answering `null` instead of falling back keeps a keyboard toggle from
 * maximizing a pane the user is not looking at.
 */
export function resolveMaximizeTogglePaneId(input: {
  root: SplitNode;
  focusedPaneId: string | null;
  explorerPaneId: string | null;
}): string | null {
  const focusedPaneId = input.focusedPaneId;
  if (!focusedPaneId) return null;
  const mainRoot = removePaneFromSplitTree(input.root, input.explorerPaneId);
  if (!mainRoot) return null;
  if (!splitNodeContainsPane(mainRoot, focusedPaneId)) return null;
  return hasMultipleVisiblePanes(mainRoot) ? focusedPaneId : null;
}

function findPane(node: SplitNode, paneId: string): SplitPane | null {
  if (node.kind === "pane") return node.pane.id === paneId ? node.pane : null;
  for (const child of node.group.children) {
    const pane = findPane(child, paneId);
    if (pane) return pane;
  }
  return null;
}
