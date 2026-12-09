import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import type { TurnSpeedRow } from "./row.js";

export type SessionProvider = TurnSpeedRow["provider"];

// Bytes read back from where the turn started: covers the first request when the start offset
// was recorded a little late.
const LOOKBACK_BYTES = 2 * 1024 * 1024;
// When the start offset is unknown, read this much of the file's tail (this turn is at the end).
const UNKNOWN_START_READ_BYTES = 8 * 1024 * 1024;
// Safety cap when the start offset is known, so a pathological read stays bounded.
const MAX_READ_BYTES = 64 * 1024 * 1024;

// A provider session id maps to one path for the daemon's lifetime; sessions never move files.
const pathCache = new Map<string, string>();

export function providerKind(provider: string): SessionProvider | null {
  const base = provider.split("/")[0];
  if (base === "claude") return "claude";
  if (base === "codex") return "codex";
  return null;
}

function claudeHome(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

function codexHome(): string {
  return process.env.CODEX_HOME || join(homedir(), ".codex");
}

async function exists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function listDirs(path: string, newestFirst = false): Promise<string[]> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    return newestFirst ? names.sort().toReversed() : names;
  } catch {
    return [];
  }
}

async function findClaudeFile(sessionId: string, cwd: string): Promise<string | null> {
  const projects = join(claudeHome(), "projects");
  const name = `${sessionId}.jsonl`;
  const guessed = join(projects, cwd.replace(/[^a-zA-Z0-9]/g, "-"), name);
  if (await exists(guessed)) return guessed;
  for (const dir of await listDirs(projects)) {
    const candidate = join(projects, dir, name);
    if (await exists(candidate)) return candidate;
  }
  return null;
}

// Codex session files live at sessions/<year>/<month>/<day>/rollout-<time>-<threadId>.jsonl;
// search the most recent days first.
async function findCodexFile(threadId: string): Promise<string | null> {
  const sessions = join(codexHome(), "sessions");
  const suffix = `-${threadId}.jsonl`;
  for (const year of await listDirs(sessions, true)) {
    for (const month of await listDirs(join(sessions, year), true)) {
      for (const day of await listDirs(join(sessions, year, month), true)) {
        const dir = join(sessions, year, month, day);
        const names = await readdir(dir).catch(() => [] as string[]);
        const hit = names.find((name) => name.endsWith(suffix));
        if (hit) return join(dir, hit);
      }
    }
  }
  return null;
}

export async function findSessionFile(
  kind: SessionProvider,
  sessionId: string,
  cwd: string,
): Promise<string | null> {
  // The session id is spliced into a path: letters, digits and dashes only, no traversal.
  if (!/^[A-Za-z0-9-]+$/.test(sessionId)) return null;
  const key = `${kind}:${sessionId}`;
  const cached = pathCache.get(key);
  if (cached && (await exists(cached))) return cached;
  const found =
    kind === "claude" ? await findClaudeFile(sessionId, cwd) : await findCodexFile(sessionId);
  if (found) pathCache.set(key, found);
  return found;
}

export async function fileSize(path: string): Promise<number> {
  return (await stat(path)).size;
}

// `offset === null` means the file position at turn start is unknown.
export async function readTurnLog(path: string, offset: number | null): Promise<string> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const from =
      offset === null ? size - UNKNOWN_START_READ_BYTES : Math.min(offset, size) - LOOKBACK_BYTES;
    const start = Math.max(from, size - MAX_READ_BYTES, 0);
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    return buffer.toString("utf8");
  } finally {
    await handle.close();
  }
}
