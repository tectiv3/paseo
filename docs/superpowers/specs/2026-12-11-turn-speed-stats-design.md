# Turn speed in turn stats

## Problem

Regular Paseo shows "Plugin timeline item unavailable." after most completed Claude and Codex turns.

Commit `44ecf2e69` moved turn-speed measurement from a plugin into the daemon.
`packages/server/src/server/agent/turn-speed/turn-speed-service.ts` appends a timeline row with
`pluginId: "turn-speed"` after each turn. The renderer stayed in the plugin's client bundle, which is
not installed, so `packages/app/src/plugins/timeline/view.tsx` renders its placeholder.
`paseo-native` has a built-in reader for the row and shows the speed in the reply footer.

## Goals

- Regular Paseo, including versions already installed, shows no placeholder.
- `paseo-native` keeps showing turn speed for Claude and Codex.
- No new protocol fields, events or capabilities.

## Rejected

- **Hide the row in the app.** It does not reach clients that are not updated. A 0.16.0 client
  connects to the affected host.
- **Send the row only to clients that opt in.** A filtered row still consumes a sequence number. The
  next live row looks like a gap, so regular Paseo drops it and runs a catch-up fetch on most turns.
- **A native-only field and event.** It keeps exact numbers but adds protocol and storage code to
  carry through every upstream sync.
- **Speed from Claude's result message.** `duration_api_ms` is a running total for the
  query, so it cannot time one turn.

  | Turn     | Session log | Result message |
  | -------- | ----------- | -------------- |
  | 1 step   | 40.0 tok/s  | 40 tok/s       |
  | 25 steps | 121.2 tok/s | 108 tok/s      |

## Design

Speed becomes a turn metric: `{ label: "Speed", value: "~121 tok/s" }`, formatted by
`formatMetricRate` in `providers/metrics.ts`. Pi, OMP and OpenCode v2 already report this label.
Turn metrics travel as `turn_completed.metrics` live and `turnMetrics` on fetched entries. They are
stamped on an existing row and consume no sequence number.

### Claude

Time each model request of the main conversation from the live SDK stream, which already includes
partial messages.

- **Start:** when the request was sent: `message_start` arrival minus its `ttft_ms`. Without
  `ttft_ms`, the latest of the turn's `init` message, the last tool result and the previous
  request's end. Claude's own startup is not model time.
- **End:** `message_stop`.
- **Tokens:** the last `message_delta.usage.output_tokens` of that request.
- Ignore messages with a `parent_tool_use_id`. They belong to subagents.
- A request with no known start, no tokens or no duration is left out.
- Reset at every turn start, including autonomous turns, and on cancel and failure.

Speed is total tokens divided by total request time. Insert it after `Model` in the turn's metrics.
`Model time` comes from the same measurement. It used to come from `duration_api_ms`, which grew with every turn.

### Codex

Codex reports no turn metrics today. Feed `TurnMeter` (`providers/turn-metrics.ts`) and attach
`measuredTurnMetrics` to the root thread's `turn_completed`.

- **Start:** when Codex accepts the turn's prompt, then each time the previous response's tools finish.
  Codex can take seconds to start up after `turn/started`.
- **End:** `thread/tokenUsage/updated`, with `tokenUsage.last` as that response's tokens.
- Ignore notifications whose thread is a subagent's.
- Skip a repeated notification for the same response, so its tokens count once.

### Removal

Delete `agent/turn-speed/`, its wiring in `bootstrap.ts`, and `AgentManager.onAgentStream` with its
listener types. Nothing else uses that hook.

### Saved rows

Rows already in `paseo.db` stay there. `Session.supportsTimelineItem` returns false for a `plugin`
item whose `pluginId` is `turn-speed`. That one check covers live events, fetches and replays, and
fetch cursors already account for filtered rows. Tag it `COMPAT(turnSpeedRows)` with a removal date.

A client that already cached one of these rows can keep showing it in that chat.

### paseo-native

- Decode `metrics` from the live `turn_completed` event and `turnMetrics` from fetched entries. Keep
  them on the turn's last assistant row.
- The live path is required: catch-up skips entries at or below the local end sequence, so stats that
  arrive with `turn_completed` are not fetched again.
- Build the footer from `Speed`, the output half of `Tokens`, and `Model time`:
  `⚡ ~121 tok/s · 9.4K tokens · 1m 27s`. Leave out any part that is missing. Show nothing without
  `Speed`.
- The tooltip drops the request count.
- Keep reading `turn-speed` rows until casa and kefir run the new daemon. Prefer metrics when both
  exist.
- Remove Turn Speed from `CompanionPlugins`. Installing that plugin would bring the rows back.

## Behavior changes

- Regular Paseo gains a Speed line in the stats popover for Claude. Codex turns gain the full set.
- `paseo-native` shows rounded speed and token counts.

## Testing

- `providers/claude/metrics.test.ts`: one request, several requests with tools, subagent messages
  ignored, missing tokens, reset between turns.
- `codex-app-server-agent.test.ts`: metrics on `turn_completed`, subagent usage ignored, repeated
  usage counted once.
- `selective-timeline-delivery.e2e.test.ts`: `turn-speed` rows are withheld live and on fetch, and
  other plugin rows still arrive.
- `AgentTimelineTests.swift`: metrics from a live event, from history, and the old-row fallback.
- **Accuracy gate:** real turns compared with the old log parser, which must agree within 5%.

  | Provider | No tools     | Tools       |
  | -------- | ------------ | ----------- |
  | Claude   | -0.6%, -0.2% | 0.0%, -0.8% |
  | Codex    | -0.2%        | -2.0%       |

## Rollout

1. `paseo-native`, which reads both formats.
2. The daemons: this Mac, casa, kefir. Restarting the daemon on port 6767 needs explicit permission.
3. Remove the old-row fallback from `paseo-native`.
