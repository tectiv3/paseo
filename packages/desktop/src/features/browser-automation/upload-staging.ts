import { constants, realpathSync, rmSync } from "node:fs";
import { mkdtemp, open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative } from "node:path";
import { pipeline } from "node:stream/promises";

// The Electron process is not sandboxed and Chromium reads an uploaded file when the page asks
// for it, long after the containment check. A path handed to the page could be swapped for a
// symlink to ~/.ssh in between, so the page gets a private copy taken from an inode this module
// verified instead.

const STALE_STAGE_MS = 60 * 60 * 1000;
const stagedDirs = new Map<string, number>();
let exitHookInstalled = false;

export class UploadStagingError extends Error {}

export function isInsideDirectory(filePath: string, directory: string): boolean {
  const relativePath = relative(directory, filePath);
  return relativePath === "" || (!relativePath.startsWith("..") && !isAbsolute(relativePath));
}

/**
 * Copies each already-contained real path to a private directory and returns the copies.
 * Rejects anything that is not a regular, singly-linked file that still resolves inside
 * `workspaceRoot` to the inode that was opened.
 */
export async function stageUploadFiles(
  realPaths: string[],
  workspaceRoot: string,
): Promise<string[]> {
  pruneStaleStages();
  const stageDir = await mkdtemp(join(tmpdir(), "paseo-upload-"));
  stagedDirs.set(stageDir, Date.now());
  installExitHook();
  const staged: string[] = [];
  for (const [index, realPath] of realPaths.entries()) {
    // One directory per file keeps same-named uploads apart and preserves the name the page sees.
    const fileDir = await mkdtemp(join(stageDir, `${index}-`));
    const destination = join(fileDir, basename(realPath));
    await copyVerified(realPath, workspaceRoot, destination);
    staged.push(destination);
  }
  return staged;
}

async function copyVerified(
  realPath: string,
  workspaceRoot: string,
  destination: string,
): Promise<void> {
  let handle;
  try {
    handle = await open(realPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    throw new UploadStagingError(`Cannot open upload file: ${(error as Error).message}`);
  }
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.nlink !== 1) {
      throw new UploadStagingError("Upload file must be a regular file with a single link");
    }
    // O_NOFOLLOW covers the last component only. Resolving again after the open catches a
    // parent directory swapped for a symlink: the path must still lead to the opened inode.
    const again = realpathSync(realPath);
    const recheck = await open(again, constants.O_RDONLY | constants.O_NOFOLLOW);
    const current = await recheck.stat().finally(() => recheck.close());
    if (
      !isInsideDirectory(again, workspaceRoot) ||
      current.ino !== opened.ino ||
      current.dev !== opened.dev
    ) {
      throw new UploadStagingError("Upload file changed while it was being checked");
    }
    const out = await open(destination, "wx", 0o600);
    try {
      await pipeline(handle.createReadStream({ autoClose: false }), out.createWriteStream());
    } finally {
      await out.close().catch(() => undefined);
    }
  } finally {
    await handle.close().catch(() => undefined);
  }
}

function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  process.once("exit", removeStagedUploads);
}

export function removeStagedUploads(): void {
  for (const dir of stagedDirs.keys()) rmSync(dir, { recursive: true, force: true });
  stagedDirs.clear();
}

function pruneStaleStages(): void {
  const cutoff = Date.now() - STALE_STAGE_MS;
  for (const [dir, createdAt] of stagedDirs) {
    if (createdAt >= cutoff) continue;
    rmSync(dir, { recursive: true, force: true });
    stagedDirs.delete(dir);
  }
}
