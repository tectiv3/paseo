import { readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// The board serves its web UI and API on the daemon machine's own loopback, so this probe never leaves
// the host and needs no configuration: the address is the board's default listener.
export const BOARD_URL = "http://127.0.0.1:7788";

// The board rescans the disk on first request, which can take seconds; leave room for it.
const BOARD_TIMEOUT_MS = 8_000;

export interface BoardProject {
  name: string;
  path: string;
  missing?: boolean;
}

export interface BoardLocation {
  url: string;
  reachable: boolean;
  error?: string;
  project: string | null;
}

// Reads require this header once BOARD_TOKEN is set on the board. Same sources as the board CLI:
// environment first, then ~/.project-board/token.
async function boardToken(): Promise<string | null> {
  if (process.env.BOARD_TOKEN) return process.env.BOARD_TOKEN;
  try {
    return (await readFile(join(homedir(), ".project-board", "token"), "utf8")).trim() || null;
  } catch {
    return null;
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function safeReal(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return path;
  }
}

// Same rule as the board CLI's resolveHere: the longest matching path wins (a sub-repo beats its outer
// workspace), and rows whose checkout no longer exists are skipped.
async function match(projects: BoardProject[], dir: string): Promise<string | null> {
  const cwd = await safeReal(dir);
  let best: string | null = null;
  let bestLen = -1;
  for (const project of projects) {
    if (project.missing || !project.path) continue;
    const projectPath = await safeReal(project.path);
    if (
      (cwd === projectPath || cwd.startsWith(projectPath + "/")) &&
      projectPath.length > bestLen
    ) {
      best = project.name;
      bestLen = projectPath.length;
    }
  }
  return best;
}

/**
 * Probes the board service on this host and resolves which board project a directory belongs to.
 * `paths` is tried in priority order (workspace directory before project root) and the first hit wins;
 * an empty list only probes. `reachable: false` carries the reason in `error`, `project` is null when no
 * path matched.
 */
export async function locateBoard(paths: string[]): Promise<BoardLocation> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BOARD_TIMEOUT_MS);
  try {
    const token = await boardToken();
    const response = await fetch(`${BOARD_URL}/api/projects`, {
      signal: controller.signal,
      headers: token ? { authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { url: BOARD_URL, reachable: false, error: `HTTP ${response.status}`, project: null };
    }
    const { projects } = (await response.json()) as { projects: BoardProject[] };
    for (const dir of paths) {
      const project = await match(projects, dir);
      if (project) return { url: BOARD_URL, reachable: true, project };
    }
    return { url: BOARD_URL, reachable: true, project: null };
  } catch (error) {
    const message = controller.signal.aborted ? "Timed out" : describeError(error);
    return { url: BOARD_URL, reachable: false, error: message, project: null };
  } finally {
    clearTimeout(timer);
  }
}
