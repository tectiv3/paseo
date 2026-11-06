import { resolve, win32 } from "node:path";
import { isGitHubHost, parseGitRemoteLocation } from "@getpaseo/protocol/git-remote";
import type { ProjectCheckoutLitePayload } from "@getpaseo/protocol/messages";
import { type CheckoutContext, getRootCommit, RootCommitReadError } from "../utils/checkout-git.js";
import { getRealpathAwareRelativePath, normalizePathForIdentity } from "../utils/path.js";

/** Persisted opaque key used to join the same repository across hosts. */
export function deriveProjectKey(input: {
  rootPath: string;
  remoteUrl: string | null;
  worktreeRoot: string | null;
  mainRepoRoot: string | null;
  rootCommit?: string | null;
  serverId?: string;
}): string {
  const remote = input.remoteUrl ? parseGitRemoteLocation(input.remoteUrl) : null;
  const selectedPath = input.worktreeRoot
    ? getRealpathAwareRelativePath(input.worktreeRoot, input.rootPath) || null
    : null;
  if (input.rootCommit) {
    const rootKey = `root:${input.rootCommit}`;
    return selectedPath ? `${rootKey}#subdir:${selectedPath.replaceAll("\\", "/")}` : rootKey;
  }
  if (remote) {
    const host = remote.port ? `${remote.host}:${remote.port}` : remote.host;
    const path = isGitHubHost(remote.host) ? remote.path.toLowerCase() : remote.path;
    const remoteKey = `remote:${host}/${path}`;
    return selectedPath ? `${remoteKey}#subdir:${selectedPath.replaceAll("\\", "/")}` : remoteKey;
  }

  const localPathParts = [
    selectedPath && input.mainRepoRoot ? input.mainRepoRoot : input.rootPath,
    selectedPath && input.mainRepoRoot ? selectedPath : "",
  ];
  const resolvedLocalPath = localPathParts.some(looksLikeWindowsPath)
    ? win32.resolve(...localPathParts)
    : resolve(...localPathParts);
  const localPath = normalizePathForIdentity(resolvedLocalPath);
  return input.serverId ? `host:${input.serverId}:${localPath}` : localPath;
}

/**
 * The single entry point for live key derivation: reads the root commit, then derives. When git
 * fails mid-read, keeps the persisted key so a transient failure does not regroup the project.
 */
export async function deriveProjectKeyForCheckout(input: {
  rootPath: string;
  checkout: Pick<ProjectCheckoutLitePayload, "remoteUrl" | "worktreeRoot" | "mainRepoRoot">;
  serverId?: string;
  persistedKey?: string | null;
  context?: CheckoutContext;
}): Promise<string> {
  const derive = (rootCommit: string | null) =>
    deriveProjectKey({
      rootPath: input.rootPath,
      remoteUrl: input.checkout.remoteUrl,
      worktreeRoot: input.checkout.worktreeRoot,
      mainRepoRoot: input.checkout.mainRepoRoot,
      rootCommit,
      serverId: input.serverId,
    });
  let rootCommit: string | null;
  try {
    rootCommit = await getRootCommit(input.rootPath, input.context);
  } catch (error) {
    if (!(error instanceof RootCommitReadError)) throw error;
    return input.persistedKey ?? derive(null);
  }
  return derive(rootCommit);
}

export function deriveProjectGroupingDisplayName(input: {
  rootPath: string;
  remoteUrl: string | null;
  worktreeRoot: string | null;
}): string {
  const selectedPath = input.worktreeRoot
    ? getRealpathAwareRelativePath(input.worktreeRoot, input.rootPath)
    : null;
  if (selectedPath) return lastPathSegment(input.rootPath);

  const remote = input.remoteUrl ? parseGitRemoteLocation(input.remoteUrl) : null;
  if (!remote) return lastPathSegment(input.rootPath);
  return remote.path.split("/").filter(Boolean).slice(-2).join("/") || input.rootPath;
}

function lastPathSegment(inputPath: string): string {
  const segments = inputPath.split(/[\\/]/u).filter(Boolean);
  return segments[segments.length - 1] ?? inputPath;
}

function looksLikeWindowsPath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/u.test(value) || /^[/\\]{2}[^/\\]+[/\\][^/\\]+/u.test(value);
}
