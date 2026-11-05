import { describe, expect, it } from "vitest";
import { changesStateSchema, defaultChangesState } from "./state";

describe("Changes pane state", () => {
  it("starts with every file diff collapsed", () => {
    expect(defaultChangesState.expandedFilePaths).toEqual([]);
    expect(changesStateSchema.parse(defaultChangesState).expandedFilePaths).toEqual([]);
  });

  it("drops preferences formerly persisted per pane without resetting local document state", () => {
    expect(
      changesStateSchema.parse({
        ...defaultChangesState,
        mode: "base",
        baseRef: "origin/main",
        layout: "split",
        wrapLines: true,
        hideWhitespace: true,
      }),
    ).toEqual(defaultChangesState);
  });

  it("keeps persisted pane fields while dropping the legacy collapse set", () => {
    expect(
      changesStateSchema.parse({
        treeVisible: true,
        treeWidth: 320,
        collapsedFilePaths: ["src/a.ts"],
        collapsedFolderPaths: ["src"],
        commitsCollapsed: false,
      }),
    ).toEqual({
      treeVisible: true,
      treeWidth: 320,
      expandedFilePaths: [],
      collapsedFolderPaths: ["src"],
      commitsCollapsed: false,
    });
  });
});
