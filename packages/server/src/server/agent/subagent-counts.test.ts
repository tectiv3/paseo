import { describe, expect, test } from "vitest";

import { countSubagents } from "./subagent-counts.js";

describe("countSubagents", () => {
  test("maps provider statuses to running, failed and total", () => {
    expect(
      countSubagents({
        providerSubagents: [
          { status: "running" },
          { status: "running" },
          { status: "completed" },
          { status: "failed" },
          { status: "canceled" },
        ],
        managedChildren: [],
      }),
    ).toEqual({ running: 2, failed: 1, total: 5 });
  });

  test("maps managed child lifecycles in the same counters", () => {
    expect(
      countSubagents({
        providerSubagents: [],
        managedChildren: [
          { status: "running", archived: false },
          { status: "error", archived: false },
          { status: "initializing", archived: false },
          { status: "idle", archived: false },
          { status: "closed", archived: false },
        ],
      }),
    ).toEqual({ running: 1, failed: 1, total: 5 });
  });

  test("skips archived children entirely", () => {
    expect(
      countSubagents({
        providerSubagents: [],
        managedChildren: [
          { status: "running", archived: true },
          { status: "error", archived: true },
          { status: "idle", archived: true },
        ],
      }),
    ).toEqual({ running: 0, failed: 0, total: 0 });
  });

  test("adds both sources and reports an empty fleet as zeros", () => {
    expect(countSubagents({ providerSubagents: [], managedChildren: [] })).toEqual({
      running: 0,
      failed: 0,
      total: 0,
    });
    expect(
      countSubagents({
        providerSubagents: [{ status: "failed" }],
        managedChildren: [{ status: "running", archived: false }],
      }),
    ).toEqual({ running: 1, failed: 1, total: 2 });
  });
});
