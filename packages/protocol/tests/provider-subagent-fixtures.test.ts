import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { z } from "zod";
import { describe, expect, test } from "vitest";
import {
  ProviderSubagentControlResponseMessageSchema,
  ProviderSubagentDescriptorPayloadSchema,
  ProviderSubagentListResponseMessageSchema,
  SessionOutboundMessageSchema,
} from "../src/messages.js";

/**
 * Conformance for the golden payloads in `tests/fixtures/provider-subagents` — see that
 * directory's README. The same bytes are copied into `paseo-native`; both repos assert their
 * own parser against them, so a field this repo stops requiring, or starts typing differently,
 * fails here rather than during an audit.
 */
const fixtureDir = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures/provider-subagents");

const PAYLOAD_FILES = [
  "provider-subagent-control-refusal-coded.json",
  "provider-subagent-control-refusal.json",
  "provider-subagent-control-success.json",
  "provider-subagent-list.json",
  "provider-subagent-statuses.json",
] as const;

type PayloadFile = (typeof PAYLOAD_FILES)[number];

function payloadPath(name: PayloadFile): string {
  return join(fixtureDir, name);
}

function readBytes(name: PayloadFile): Buffer {
  return readFileSync(payloadPath(name));
}

function readJson(name: PayloadFile): unknown {
  return JSON.parse(readBytes(name).toString("utf8"));
}

function readJsonObject(name: PayloadFile): Record<string, unknown> {
  return readJson(name) as Record<string, unknown>;
}

type ControlMessage = z.infer<typeof ProviderSubagentControlResponseMessageSchema>;

function parseControl(name: PayloadFile): ControlMessage {
  // Parsed twice on purpose: once by the message schema the client dispatches on, once by the
  // session union, so dropping the message from the union cannot leave this test green.
  ProviderSubagentControlResponseMessageSchema.parse(readJson(name));
  const message = SessionOutboundMessageSchema.parse(readJson(name));
  expect(message.type).toBe("agent.provider_subagents.control.response");
  return ProviderSubagentControlResponseMessageSchema.parse(readJson(name));
}

/**
 * `accepted`/`error` landed in v0.21.0 under `COMPAT(control-envelope)` and are optional, so the
 * old daemons still in the field omit them. Both shapes must parse: the capture alone proves the
 * old payload is readable, the copy below proves the envelope is additive rather than a rename.
 */
function withControlEnvelope(message: ControlMessage, accepted: boolean, error: string | null) {
  return { ...message, payload: { ...message.payload, accepted, error } };
}

describe("provider-subagent list golden payload", () => {
  const message = ProviderSubagentListResponseMessageSchema.parse(
    readJson("provider-subagent-list.json"),
  );
  const rows = message.payload.subagents;
  const running = rows.filter((row) => row.status === "running");

  test("it is the message the client dispatches on", () => {
    expect(SessionOutboundMessageSchema.parse(readJson("provider-subagent-list.json")).type).toBe(
      "agent.provider_subagents.list.response",
    );
    expect(message.payload.error).toBeNull();
  });

  test("the capture holds 10 pi rows, one of them running", () => {
    expect(rows).toHaveLength(10);
    expect(new Set(rows.map((row) => row.provider))).toEqual(new Set(["pi"]));
    expect(rows.filter((row) => row.status === "completed")).toHaveLength(9);
    expect(running).toHaveLength(1);
    expect(running[0]?.title).toBe("worker");
    expect(running[0]?.capabilities).toEqual(["stop", "background"]);
    expect(running[0]?.subtitle).toBeNull();
  });

  test("a settled row offers nothing, which is [] and not an absent key", () => {
    for (const row of rows.filter((entry) => entry.status !== "running")) {
      expect(row.capabilities).toEqual([]);
    }
  });

  test("every row points at its parent and at its own creation tool call", () => {
    for (const row of rows) {
      expect(row.parentAgentId).toBe(message.payload.parentAgentId);
      expect(row.toolCallId).toBe(row.id);
      expect(row.parentSubagentId).toBeNull();
      expect(Number.isNaN(Date.parse(row.createdAt))).toBe(false);
      expect(Number.isNaN(Date.parse(row.updatedAt))).toBe(false);
      expect(Date.parse(row.updatedAt)).toBeGreaterThanOrEqual(Date.parse(row.createdAt));
    }
  });

  test("cwd is present and null, the shape a client must not read as a workspace", () => {
    for (const row of rows) {
      expect(Object.hasOwn(row, "cwd")).toBe(true);
      expect(row.cwd).toBeNull();
    }
  });

  test("the capture predates controlChannel, so every row omits the key", () => {
    for (const row of rows) {
      expect(Object.hasOwn(row, "controlChannel")).toBe(false);
    }
  });
});

describe("provider-subagent control golden payloads", () => {
  test("success reports the provider's pre-action state, still running", () => {
    const message = parseControl("provider-subagent-control-success.json");
    expect(message.payload.ok).toBe(true);
    expect(message.payload.action).toBe("stop");
    // MEASURED: a successful stop echoes the row as the provider last described it, before the
    // action lands, so a client folding this response into its cache must not treat it as done.
    expect(message.payload.status).toBe("running");
    expect(message.payload.capabilities).toEqual(["stop"]);
    expect(message.payload.code).toBeUndefined();
    expect(message.payload.reason).toBeUndefined();
  });

  test("a provider refusal carries prose and no code", () => {
    const message = parseControl("provider-subagent-control-refusal.json");
    expect(message.payload.ok).toBe(false);
    expect(message.payload.code).toBeUndefined();
    expect(message.payload.reason).toMatch(/\S/);
    expect(message.payload.status).toBeUndefined();
    expect(message.payload.capabilities).toBeUndefined();
  });

  test("a daemon refusal codes subagent_missing", () => {
    const message = parseControl("provider-subagent-control-refusal-coded.json");
    expect(message.payload.ok).toBe(false);
    expect(message.payload.code).toBe("subagent_missing");
    expect(message.payload.action).toBe("stop");
    expect(message.payload.subagentId).toBe("no-such-row-000000000000");
    expect(message.payload.reason).toMatch(/\S/);
  });

  test("all three parse as captured, without accepted or error", () => {
    for (const name of PAYLOAD_FILES.filter((file) => file.includes("-control-"))) {
      const message = parseControl(name);
      const payload = readJsonObject(name).payload as Record<string, unknown>;
      expect(Object.hasOwn(payload, "accepted")).toBe(false);
      expect(Object.hasOwn(payload, "error")).toBe(false);
      expect(message.payload.accepted).toBeUndefined();
      expect(message.payload.error).toBeUndefined();
    }
  });

  test("all three parse with the accepted/error envelope a v0.21 daemon adds", () => {
    for (const name of PAYLOAD_FILES.filter((file) => file.includes("-control-"))) {
      const message = parseControl(name);
      // The daemon's rule, restated here so a fixture that flips `ok` without flipping the
      // envelope cannot be authored by hand unnoticed.
      const accepted = message.payload.ok;
      const error = accepted ? null : (message.payload.reason ?? "refused");

      const enveloped = ProviderSubagentControlResponseMessageSchema.parse(
        withControlEnvelope(message, accepted, error),
      );
      expect(enveloped.payload.accepted).toBe(accepted);
      expect(enveloped.payload.error).toBe(error);
      expect(enveloped.payload.ok).toBe(message.payload.ok);
    }
  });
});

describe("provider-subagent status vocabulary", () => {
  const statusSchema = ProviderSubagentDescriptorPayloadSchema.shape.status;
  const fixture = readJsonObject("provider-subagent-statuses.json");
  const rows = fixture.rows as { id: string; status: string }[];

  test("the protocol closes the vocabulary at four values", () => {
    expect([...statusSchema.options]).toEqual(["running", "completed", "failed", "canceled"]);
    expect(rows).toHaveLength(6);
    expect(typeof fixture.note).toBe("string");
  });

  test("the four protocol values parse where a descriptor uses them", () => {
    const known = rows.filter((row) => statusSchema.safeParse(row.status).success);
    expect(known.map((row) => row.status)).toEqual(["running", "completed", "failed", "canceled"]);

    for (const row of known) {
      expect(
        ProviderSubagentDescriptorPayloadSchema.safeParse({
          id: row.id,
          parentAgentId: "parent-1",
          provider: "pi",
          title: null,
          description: null,
          status: row.status,
          createdAt: "2026-12-11T10:00:00.000Z",
          updatedAt: "2026-12-11T10:00:00.000Z",
          toolCallId: null,
          cwd: null,
          capabilities: [],
          controlChannel: true,
        }).success,
      ).toBe(true);
    }
  });

  test("the two wire values outside the protocol are rejected, not coerced", () => {
    // These rows exist so a client's tolerance stays a client decision: the daemon must never
    // send them, and if it starts to, this assertion is what fails first.
    for (const id of ["sub-errored", "sub-empty"]) {
      const row = rows.find((entry) => entry.id === id);
      expect(row).toBeDefined();
      expect(statusSchema.safeParse(row?.status).success).toBe(false);
    }
    expect(rows.find((row) => row.id === "sub-errored")?.status).toBe("errored");
    expect(rows.find((row) => row.id === "sub-empty")?.status).toBe("");
  });
});

describe("provider-subagent fixture directory", () => {
  test("holds exactly the agreed payload names, so a copy cannot silently go missing", () => {
    const present = readdirSync(fixtureDir)
      .filter((name) => name.endsWith(".json"))
      .sort();
    expect(present).toEqual([...PAYLOAD_FILES].sort());
    expect(readdirSync(fixtureDir)).toContain("SHA256SUMS");
  });

  test("SHA256SUMS matches every payload byte for byte", () => {
    const manifest = readFileSync(join(fixtureDir, "SHA256SUMS"), "utf8");
    const entries = manifest
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => {
        const match = /^(?<hash>[0-9a-f]{64}) {2}(?<name>\S+)$/.exec(line);
        expect(match, `malformed SHA256SUMS line: ${line}`).not.toBeNull();
        return { hash: match?.groups?.hash ?? "", name: match?.groups?.name ?? "" };
      });

    // Set equality, not a count: an added payload that skips the manifest must fail, and a
    // manifest line for a file nobody copied must fail too.
    expect(new Set(entries.map((entry) => entry.name))).toEqual(new Set(PAYLOAD_FILES));

    for (const entry of entries) {
      const actual = createHash("sha256")
        .update(readBytes(entry.name as PayloadFile))
        .digest("hex");
      expect(actual, entry.name).toBe(entry.hash);
    }
  });
});
