import { describe, expect, test } from "vitest";
import { SessionInboundMessageSchema, SessionOutboundMessageSchema } from "./messages.js";

describe("provider subagent protocol", () => {
  test("accepts a scoped timeline request and structured live update", () => {
    expect(
      SessionInboundMessageSchema.parse({
        type: "agent.provider_subagents.timeline.get.request",
        parentAgentId: "parent-1",
        subagentId: "child-1",
        requestId: "request-1",
      }),
    ).toMatchObject({ parentAgentId: "parent-1", subagentId: "child-1" });

    expect(
      SessionOutboundMessageSchema.parse({
        type: "agent.provider_subagents.update",
        payload: {
          kind: "timeline",
          parentAgentId: "parent-1",
          subagentId: "child-1",
          provider: "claude",
          epoch: "epoch-1",
          seq: 4,
          timestamp: "2026-07-12T10:00:00.000Z",
          item: { type: "assistant_message", text: "Found it." },
        },
      }),
    ).toMatchObject({
      payload: {
        kind: "timeline",
        parentAgentId: "parent-1",
        subagentId: "child-1",
        seq: 4,
      },
    });
  });

  test("accepts a subagent control request and answer without new required fields", () => {
    expect(
      SessionInboundMessageSchema.parse({
        type: "agent.provider_subagents.control.request",
        parentAgentId: "parent-1",
        subagentId: "child-1",
        action: "stop",
        requestId: "request-1",
      }),
    ).toMatchObject({ subagentId: "child-1", action: "stop" });

    expect(
      SessionOutboundMessageSchema.parse({
        type: "agent.provider_subagents.control.response",
        payload: {
          requestId: "request-1",
          parentAgentId: "parent-1",
          subagentId: "child-1",
          action: "background",
          ok: false,
          code: "subagent_missing",
          reason: "This subagent is no longer listed for the agent.",
        },
      }),
    ).toMatchObject({ payload: { ok: false, action: "background", code: "subagent_missing" } });

    // A provider refusal carries its own sentence and no code.
    expect(
      SessionOutboundMessageSchema.parse({
        type: "agent.provider_subagents.control.response",
        payload: {
          requestId: "request-1",
          parentAgentId: "parent-1",
          subagentId: "child-1",
          action: "background",
          ok: false,
          reason: "background applies to foreground single-mode runs only",
        },
      }),
    ).toMatchObject({ payload: { ok: false, action: "background" } });

    // Every new field is optional: a daemon from before controls still parses.
    expect(
      SessionOutboundMessageSchema.parse({
        type: "agent.provider_subagents.list.response",
        payload: {
          requestId: "request-1",
          parentAgentId: "parent-1",
          subagents: [
            {
              id: "child-1",
              parentAgentId: "parent-1",
              provider: "pi",
              title: "scout",
              description: null,
              status: "running",
              createdAt: "2026-11-05T10:00:00.000Z",
              updatedAt: "2026-11-05T10:00:00.000Z",
              toolCallId: "call-1",
              capabilities: ["stop"],
            },
          ],
          error: null,
        },
      }),
    ).toMatchObject({
      payload: { subagents: [{ capabilities: ["stop"] }] },
    });
  });

  test("accepts a provider child working directory while remaining compatible when absent", () => {
    const descriptor = {
      id: "child-1",
      parentAgentId: "parent-1",
      provider: "opencode",
      title: "Explore",
      description: null,
      status: "running",
      createdAt: "2026-07-12T10:00:00.000Z",
      updatedAt: "2026-07-12T10:00:00.000Z",
      toolCallId: null,
    };

    expect(
      SessionOutboundMessageSchema.parse({
        type: "agent.provider_subagents.list.response",
        payload: {
          requestId: "request-1",
          parentAgentId: "parent-1",
          subagents: [{ ...descriptor, cwd: "/workspace/child" }],
          error: null,
        },
      }),
    ).toMatchObject({ payload: { subagents: [{ cwd: "/workspace/child" }] } });

    expect(
      SessionOutboundMessageSchema.parse({
        type: "agent.provider_subagents.list.response",
        payload: {
          requestId: "request-2",
          parentAgentId: "parent-1",
          subagents: [descriptor],
          error: null,
        },
      }),
    ).toMatchObject({ payload: { subagents: [{ id: "child-1" }] } });
  });
});
