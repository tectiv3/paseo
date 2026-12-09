import { z } from "zod";

/**
 * The data contract of the "generation speed" row. The daemon writes it and the native client
 * validates it against the same shape before rendering, so the keys here are wire format.
 */
export const TURN_SPEED_PLUGIN_ID = "turn-speed";
export const TURN_SPEED_ROW_KIND = "turn-speed";
export const TURN_SPEED_ROW_VERSION = 1;

export const turnSpeedRowSchema = z.object({
  /** Which session log the numbers came from: claude = Claude Code, codex = Codex. */
  provider: z.enum(["claude", "codex"]),
  /** Output tokens of every model request in the turn, thinking/reasoning tokens included. */
  outputTokens: z.number().int().nonnegative(),
  /** Summed duration of those requests in ms: no tool time, includes time to first token. */
  generationMs: z.number().nonnegative(),
  /** Number of model requests in the turn. */
  requests: z.number().int().positive(),
  /** outputTokens ÷ generationMs, in tokens per second. */
  tokensPerSecond: z.number().nonnegative(),
});

export type TurnSpeedRow = z.output<typeof turnSpeedRowSchema>;
