import { readdir, realpath, stat } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { PathKind, SandboxFilesystem } from "./seatbelt-profile.js";

// A missing tail is resolved against its nearest existing ancestor, so a grant on a path that
// does not exist yet still names the real location Seatbelt will compare against. Never skipped:
// Seatbelt matches real paths, so an unresolved symlink would silently grant nothing or the wrong
// thing.
async function resolveWithAncestor(absolute: string): Promise<string> {
  try {
    return await realpath(absolute);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const parent = dirname(absolute);
    if (parent === absolute) return absolute;
    return resolve(await resolveWithAncestor(parent), relative(parent, absolute));
  }
}

export function createSandboxFilesystem(): SandboxFilesystem {
  return {
    resolve: (path) => resolveWithAncestor(resolve(path)),
    kind: async (path): Promise<PathKind> => {
      try {
        return (await stat(path)).isDirectory() ? "dir" : "file";
      } catch {
        return "missing";
      }
    },
    // A directory the daemon cannot list (a file, a missing path) has no links to report; the
    // grant itself is still emitted.
    symlinks: async (path) => {
      const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
      return entries
        .filter((entry) => entry.isSymbolicLink())
        .map((entry) => join(path, entry.name));
    },
  };
}
