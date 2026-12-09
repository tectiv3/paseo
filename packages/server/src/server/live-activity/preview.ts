// Pure functions: preview text for notification bodies. Ported from the app's
// packages/protocol/src/agent-attention-notification.ts (buildNotificationPreview /
// stripMarkdownToText / buildPermissionDetails / findLatestAssistantMessageFromTimeline), with
// code-point-safe clipping and without falling back to raw tool input.

export const NOTIFICATION_PREVIEW_LIMIT = 220;

/** Collapse whitespace (newlines included) into single spaces and trim. */
export function normalizeNotificationText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Clip to `limit` code points and end with "..." (as upstream does); code-point counting keeps emoji intact. */
export function truncateNotificationText(text: string, limit: number): string {
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const trimmed = chars
    .slice(0, Math.max(0, limit - 3))
    .join("")
    .trimEnd();
  return trimmed.length > 0 ? `${trimmed}...` : chars.slice(0, limit).join("");
}

/**
 * Input is clipped before processing: the notification only shows 220 chars, so an oversized reply
 * does not need the whole regex pass (and long whitespace runs cannot cause heavy backtracking).
 */
export const PREVIEW_INPUT_MAX_CHARS = 4000;

/** Strip Markdown markers but keep the text (code blocks keep their content, links keep their label). */
export function stripMarkdownToText(markdown: string): string {
  let text = Array.from(markdown).slice(0, PREVIEW_INPUT_MAX_CHARS).join("").replace(/\r\n/g, "\n");
  // Drop fence lines, keep the code itself (line-leading spaces/tabs only, never across lines).
  text = text.replace(/^[ \t]*```[^\n]*$/gm, "");
  text = text.replace(/^[ \t]*~~~[^\n]*$/gm, "");
  // Images / links.
  text = text.replace(/!\[([^\]]*)\]\((?:[^()\\]|\\.)*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\((?:[^()\\]|\\.)*\)/g, "$1");
  // Line-leading structure: headings, quotes, lists, rules.
  text = text.replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, "");
  text = text.replace(/^[ \t]{0,3}>+[ \t]?/gm, "");
  text = text.replace(/^[ \t]{0,3}(?:[*+-]|\d+\.)[ \t]+/gm, "");
  text = text.replace(/^[ \t]{0,3}(?:[-*_][ \t]*){3,}$/gm, "");
  // Inline markers.
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/\*\*([^*]+)\*\*/g, "$1");
  text = text.replace(/__([^_]+)__/g, "$1");
  text = text.replace(/\*([^*\n]+)\*/g, "$1");
  text = text.replace(/_([^_\n]+)_/g, "$1");
  text = text.replace(/~~([^~]+)~~/g, "$1");
  // Angle-bracket autolinks.
  text = text.replace(/<([^>\n]+)>/g, "$1");
  return text;
}

/** Notification body preview: strip Markdown → collapse whitespace → clip to 220 chars; null when empty. */
export function buildNotificationPreview(text: string | null | undefined): string | null {
  if (!text) return null;
  const normalized = normalizeNotificationText(stripMarkdownToText(text));
  if (!normalized) return null;
  return truncateNotificationText(normalized, NOTIFICATION_PREVIEW_LIMIT);
}

export function safeStringify(value: unknown): string | null {
  try {
    return JSON.stringify(value) ?? null;
  } catch {
    return null;
  }
}

/**
 * A permission request's details: title and description (when different) joined with " - "; otherwise
 * the tool name / kind. Unlike upstream this never falls back to the tool input or metadata JSON,
 * which can carry tokens to Apple's push servers and onto a lock screen.
 */
export function buildPermissionDetails(
  request:
    | {
        title?: string | null;
        description?: string | null;
        name?: string | null;
        kind?: string | null;
      }
    | null
    | undefined,
): string | null {
  if (!request) return null;
  const title = request.title?.trim();
  const description = request.description?.trim();
  const details: string[] = [];
  if (title) details.push(title);
  if (description && description !== title) details.push(description);
  if (details.length > 0) return details.join(" - ");
  return request.name?.trim() || request.kind || null;
}

export interface TimelineItemLike {
  type: string;
  text?: unknown;
}

/** Trailing run of assistant_message items at the end of the timeline is the last reply (providers stream chunks). */
export function findLatestAssistantMessageFromTimeline(
  timeline: readonly TimelineItemLike[],
): string | null {
  const chunks: string[] = [];
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const item = timeline[i];
    if (item.type !== "assistant_message" || typeof item.text !== "string") {
      if (chunks.length > 0) break;
      continue;
    }
    chunks.push(item.text);
  }
  if (chunks.length === 0) return null;
  return chunks.toReversed().join("");
}

/** Entries from timeline.refetch: normally { item: {...} }, but a bare item is accepted too. */
export function latestReplyFromEntries(entries: readonly unknown[]): string | null {
  const items: TimelineItemLike[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as { item?: unknown; type?: unknown };
    const item = (e.item && typeof e.item === "object" ? e.item : e) as {
      type?: unknown;
      text?: unknown;
    };
    if (typeof item.type === "string") items.push({ type: item.type, text: item.text });
  }
  return findLatestAssistantMessageFromTimeline(items);
}
