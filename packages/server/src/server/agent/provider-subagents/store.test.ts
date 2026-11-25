import { describe, expect, test } from "vitest";
import { ProviderSubagentStore } from "./store.js";

describe("ProviderSubagentStore", () => {
  test("keeps provider children and their timelines scoped to the parent agent", () => {
    const subagents = new ProviderSubagentStore();

    subagents.apply("parent-a", "codex", {
      type: "upsert",
      id: "child-1",
      title: "Explore",
      cwd: "/workspace/child",
      status: "running",
      timestamp: "2026-07-12T10:00:00.000Z",
    });
    subagents.apply("parent-a", "codex", {
      type: "timeline",
      id: "child-1",
      item: { type: "assistant_message", text: "Found it." },
      timestamp: "2026-07-12T10:00:01.000Z",
    });
    subagents.apply("parent-a", "codex", {
      type: "upsert",
      id: "child-1",
      status: "completed",
      timestamp: "2026-07-12T10:00:02.000Z",
    });
    subagents.apply("parent-b", "claude", {
      type: "upsert",
      id: "child-1",
      title: "Review",
      status: "running",
      timestamp: "2026-07-12T10:00:03.000Z",
    });

    expect(subagents.list("parent-a")).toEqual([
      expect.objectContaining({
        id: "child-1",
        parentAgentId: "parent-a",
        provider: "codex",
        title: "Explore",
        cwd: "/workspace/child",
        status: "completed",
        createdAt: "2026-07-12T10:00:00.000Z",
        updatedAt: "2026-07-12T10:00:02.000Z",
      }),
    ]);
    expect(subagents.fetchTimeline("parent-a", "child-1").rows).toMatchObject([
      {
        seq: 1,
        timestamp: "2026-07-12T10:00:01.000Z",
        item: { type: "assistant_message", text: "Found it." },
      },
    ]);
    expect(subagents.list("parent-b")[0]).toMatchObject({ provider: "claude", title: "Review" });
    expect(subagents.deleteParent("parent-a")).toEqual([
      { type: "remove", parentAgentId: "parent-a", subagentId: "child-1" },
    ]);
    expect(subagents.list("parent-a")).toEqual([]);
    expect(subagents.list("parent-b")).toHaveLength(1);
  });

  test("keeps a control id and capabilities through partial upserts", () => {
    const subagents = new ProviderSubagentStore();
    subagents.apply("parent-a", "pi", {
      type: "upsert",
      id: "call-1",
      title: "scout",
      status: "running",
      controlId: "run-1",
      capabilities: ["stop", "background"],
    });

    // Presentation-only upserts say nothing about control, so they must not blank it.
    subagents.apply("parent-a", "pi", { type: "upsert", id: "call-1", subtitle: "scout · 2t" });
    expect(subagents.get("parent-a", "call-1")).toMatchObject({
      controlId: "run-1",
      capabilities: ["stop", "background"],
    });

    subagents.apply("parent-a", "pi", {
      type: "upsert",
      id: "call-1",
      status: "canceled",
      capabilities: [],
    });
    expect(subagents.get("parent-a", "call-1")).toMatchObject({
      status: "canceled",
      capabilities: [],
      controlId: "run-1",
    });
  });

  test("resolves a duplicate id upsert to the run its last explicit control id named", () => {
    const subagents = new ProviderSubagentStore();
    subagents.apply("parent-a", "pi", {
      type: "upsert",
      id: "call-1",
      status: "running",
      controlId: "run-1",
      capabilities: ["stop"],
    });
    subagents.apply("parent-a", "pi", {
      type: "upsert",
      id: "call-1",
      status: "running",
      controlId: "run-2",
    });

    // The row is identified by its `id`, so the newer run replaces the older one in place. The
    // capabilities stay as the last fact the provider reported; the next list read replaces them
    // with what the provider says about `run-2`.
    expect(subagents.get("parent-a", "call-1")).toMatchObject({
      id: "call-1",
      controlId: "run-2",
      capabilities: ["stop"],
    });

    // A later partial upsert says nothing about the run, so it keeps the one just stored.
    subagents.apply("parent-a", "pi", { type: "upsert", id: "call-1", subtitle: "scout · 2t" });
    expect(subagents.get("parent-a", "call-1")?.controlId).toBe("run-2");
    expect(subagents.list("parent-a")).toHaveLength(1);
  });

  test("limits oversized provider child tool output before storage", () => {
    const subagents = new ProviderSubagentStore();
    const output = "x".repeat(70 * 1024);
    const update = subagents.apply("parent-a", "opencode", {
      type: "timeline",
      id: "child-1",
      item: {
        type: "tool_call",
        callId: "call-1",
        name: "shell",
        status: "completed",
        error: null,
        detail: { type: "shell", command: "print", output },
      },
    });

    expect(update.type).toBe("timeline");
    const [row] = subagents.fetchTimeline("parent-a", "child-1").rows;
    expect(row?.item).toMatchObject({
      type: "tool_call",
      detail: { type: "shell", output: expect.stringMatching(/^x+…\[truncated \d+\.\d KB\]$/) },
    });
  });

  test("pages provider history on projected item boundaries", () => {
    const subagents = new ProviderSubagentStore();
    for (let index = 0; index < 101; index += 1) {
      subagents.apply("parent-a", "opencode", {
        type: "timeline",
        id: "child-1",
        item: { type: "assistant_message", text: String(index) },
      });
    }

    const page = subagents.fetchTimeline("parent-a", "child-1", {
      direction: "tail",
      limit: 1,
    });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]?.seqStart).toBe(1);
    expect(page.rows[0]?.item).toMatchObject({
      text: Array.from({ length: 101 }, (_, i) => String(i)).join(""),
    });
    expect(page.rows.at(-1)?.seq).toBe(101);
    expect(page.hasOlder).toBe(false);
  });
});
