// Ported from zwmmm/title-style (MIT License, © zwmmm).
// Upstream: https://github.com/zwmmm/title-style — shared/settings.ts.
import { z } from "zod";

import { DEFAULT_INSTRUCTIONS } from "./prompt.js";

/** The `agents.titleStyle` fragment of the persisted daemon config. */
export const TitleStyleConfigSchema = z
  .object({
    enabled: z
      .boolean()
      .optional()
      .describe(
        "Rename new workspaces with an LLM-generated title. When on, the daemon's English workspace auto-namer leaves the title alone.",
      ),
    instructions: z
      .string()
      .optional()
      .describe(`Title instructions for the model. Defaults to: ${DEFAULT_INSTRUCTIONS}`),
    model: z
      .string()
      .optional()
      .describe(
        "Provider/model override such as claude/haiku. Empty follows agents.metadataGeneration.providers.",
      ),
  })
  .strict();

export type TitleStyleConfig = z.infer<typeof TitleStyleConfigSchema>;

export interface TitleStyleSettings {
  enabled: boolean;
  instructions: string;
  model: string;
}

/**
 * Single predicate shared by the title namer and the English workspace auto-namer, so both read
 * the same switch instead of each keeping its own copy of the rule.
 */
export function isTitleStyleEnabled(
  config: { titleStyle?: TitleStyleConfig | undefined } | null | undefined,
): boolean {
  return config?.titleStyle?.enabled === true;
}

export function resolveTitleStyleSettings(
  config: { titleStyle?: TitleStyleConfig | undefined } | null | undefined,
): TitleStyleSettings {
  return {
    enabled: isTitleStyleEnabled(config),
    instructions: config?.titleStyle?.instructions?.trim() || DEFAULT_INSTRUCTIONS,
    model: config?.titleStyle?.model?.trim() ?? "",
  };
}
