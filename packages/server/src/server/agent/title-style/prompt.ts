// Ported from zwmmm/title-style (MIT License, © zwmmm).
// Upstream: https://github.com/zwmmm/title-style — server/namer.ts and shared/settings.ts.

export const DEFAULT_INSTRUCTIONS =
  "用简体中文生成一个简短的任务型标题（不超过 30 个字）：请求的操作 + 具体对象 + 关键标识符。直接输出标题文本，不要解释、引号或前后缀。";

const MAX_TITLE_CHARS = 80;
// The title only needs enough of the first prompt to say what the task is.
const PROMPT_SOURCE_MAX_CHARS = 600;

export interface TitlePromptInput {
  instructions: string;
  source: string;
  maxSourceChars?: number;
}

export function buildTitlePrompt(input: TitlePromptInput): string {
  const instructions = input.instructions.trim() || DEFAULT_INSTRUCTIONS;
  const source = input.source
    .trim()
    .slice(0, input.maxSourceChars ?? PROMPT_SOURCE_MAX_CHARS)
    .trim();
  return [
    "根据下面的用户请求，为这个编码会话生成一个标题。",
    "",
    instructions,
    "",
    "用户请求：",
    '"""',
    source,
    '"""',
    "",
    '只返回 JSON，格式：{"title": "…"}，不要输出其他内容。',
  ].join("\n");
}

/**
 * Three fallbacks, in the order a model is likely to violate the JSON contract: a clean JSON
 * object, a `"title":` field embedded in prose, then the first non-empty line as a bare title.
 */
export function extractTitle(text: string | null): string | null {
  if (!text) return null;
  const cleaned = text.trim();
  try {
    const parsed = JSON.parse(cleaned) as { title?: unknown };
    if (typeof parsed.title === "string" && parsed.title.trim()) return parsed.title.trim();
  } catch {
    // Not JSON; fall through to pattern extraction.
  }
  const match = cleaned.match(/"title"\s*:\s*"([^"]+)"/);
  if (match) return match[1].trim();
  const line = cleaned
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find(Boolean);
  return line ? line.replace(/^["'`\s]+|["'`\s]+$/g, "") || null : null;
}

export function sanitizeTitle(title: string): string | null {
  const oneLine = title.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_CHARS).trim();
  return oneLine || null;
}
