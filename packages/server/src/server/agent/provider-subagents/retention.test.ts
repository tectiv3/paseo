import { describe, expect, test } from "vitest";
import {
  isProviderSubagentListed,
  PROVIDER_SUBAGENT_TERMINAL_RETENTION_MS,
  projectProviderSubagentListing,
  type ProviderSubagentListingContext,
} from "./retention.js";
import type { ProviderSubagentStatus } from "./control.js";
import type { ProviderSubagentDescriptor } from "./store.js";

const NOW = Date.parse("2026-12-11T12:00:00.000Z");

function row(
  id: string,
  status: ProviderSubagentStatus,
  times: { updatedAt: string; terminalAt?: string | null },
): ProviderSubagentDescriptor {
  return {
    id,
    parentAgentId: "parent-1",
    parentSubagentId: null,
    provider: "pi",
    title: id,
    description: null,
    status,
    createdAt: "2026-12-11T10:00:00.000Z",
    updatedAt: times.updatedAt,
    ...(times.terminalAt === undefined ? {} : { terminalAt: times.terminalAt }),
    toolCallId: id,
    cwd: null,
    subtitle: null,
    controlId: null,
    capabilities: null,
  };
}

function listing(now: number, parentTurnEnded = true): ProviderSubagentListingContext {
  return { now, parentTurnEnded };
}

const settledLongAgo = "2026-12-11T11:00:00.000Z";
const settledJustNow = new Date(NOW - 1000).toISOString();

describe("provider subagent list retention", () => {
  test("drops a terminal row once the retention window has passed", () => {
    expect(
      isProviderSubagentListed(
        row("done", "completed", { updatedAt: settledLongAgo }),
        listing(NOW),
      ),
    ).toBe(false);
  });

  test("keeps a terminal row inside the window, measured from the same clock", () => {
    const boundary = new Date(NOW - (PROVIDER_SUBAGENT_TERMINAL_RETENTION_MS - 1)).toISOString();
    expect(
      isProviderSubagentListed(
        row("just-finished", "failed", { updatedAt: boundary }),
        listing(NOW),
      ),
    ).toBe(true);
    expect(
      isProviderSubagentListed(
        row("exactly-a-window-old", "canceled", {
          updatedAt: new Date(NOW - PROVIDER_SUBAGENT_TERMINAL_RETENTION_MS).toISOString(),
        }),
        listing(NOW),
      ),
    ).toBe(false);
  });

  test("never drops a running row, however old", () => {
    expect(
      isProviderSubagentListed(
        row("still-going", "running", { updatedAt: "2020-01-01T00:00:00.000Z" }),
        listing(NOW),
      ),
    ).toBe(true);
  });

  test("keeps terminal rows while the parent's turn is in flight", () => {
    expect(
      isProviderSubagentListed(row("done", "completed", { updatedAt: settledLongAgo }), {
        now: NOW,
        parentTurnEnded: false,
      }),
    ).toBe(true);
  });

  test("measures from the terminal stamp, not from a later re-announcement", () => {
    const reannounced = row("done", "completed", {
      terminalAt: settledLongAgo,
      updatedAt: new Date(NOW - 1000).toISOString(),
    });
    expect(isProviderSubagentListed(reannounced, listing(NOW))).toBe(false);
  });

  test("falls back to updatedAt for a row stored before the terminal stamp existed", () => {
    expect(
      isProviderSubagentListed(
        row("legacy", "completed", { updatedAt: "2020-01-01T00:00:00.000Z" }),
        listing(NOW),
      ),
    ).toBe(false);
  });

  test("keeps a row whose stamp cannot be read instead of guessing at its age", () => {
    expect(
      isProviderSubagentListed(
        row("broken", "completed", { updatedAt: "not a timestamp" }),
        listing(NOW),
      ),
    ).toBe(true);
  });

  test("projects a listing without dropping the stored rows", () => {
    const rows = [
      row("running", "running", { updatedAt: "2020-01-01T00:00:00.000Z" }),
      row("fresh", "completed", { updatedAt: settledJustNow }),
      row("stale", "completed", { updatedAt: settledLongAgo }),
    ];
    expect(projectProviderSubagentListing(rows, listing(NOW)).map(({ id }) => id)).toEqual([
      "running",
      "fresh",
    ]);
    expect(rows.map(({ id }) => id)).toEqual(["running", "fresh", "stale"]);
  });
});
