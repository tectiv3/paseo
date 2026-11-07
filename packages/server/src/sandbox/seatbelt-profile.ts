import { dirname, isAbsolute, sep } from "node:path";
import {
  expandHome,
  sandboxConfigHash,
  SandboxConfigError,
  type SandboxConfig,
} from "./sandbox-config.js";
import type { ProviderSandboxPaths } from "./provider-sandbox-paths.js";

export type PathKind = "dir" | "file" | "missing";

export interface SandboxFilesystem {
  /** Realpath of an existing path; for a missing one, its nearest existing ancestor plus the rest. */
  resolve(path: string): Promise<string>;
  kind(path: string): Promise<PathKind>;
  /** Absolute paths of the symlinks directly inside a directory; empty when it cannot be read. */
  symlinks(path: string): Promise<string[]>;
}

export interface ResolvedProviderBinary {
  command: string;
  /** Realpath of the command found on the launcher's PATH. */
  realPath: string;
  installDirs: string[];
}

export interface SeatbeltProfileInput {
  config: SandboxConfig;
  home: string;
  paseoHome: string;
  configFile: string;
  providers: ProviderSandboxPaths[];
  providerBinaries: ResolvedProviderBinary[];
  /** What the daemon itself needs to start: its runtime, code and helpers. Read-only. */
  launcherReads?: string[];
  fs: SandboxFilesystem;
}

export interface SeatbeltProfile {
  profile: string;
  hash: string;
  warnings: string[];
}

// Directories every agent needs, beyond the providers' own state.
const SHARED_READ_WRITE = [".npm", ".cache", "Library/Caches", "Library/Logs"] as const;
const SYSTEM_READ_WRITE = ["/private/tmp", "/private/var/tmp", "/private/var/folders"] as const;
const ALWAYS_READ = [".npmrc", ".gitconfig"] as const;
const DEVICE_LITERALS = [
  "/dev/null",
  "/dev/zero",
  "/dev/random",
  "/dev/urandom",
  "/dev/tty",
  "/dev/stdin",
  "/dev/stdout",
  "/dev/stderr",
  "/dev/ptmx",
] as const;

export function quoteSeatbeltString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

function escapeRegexLiteral(value: string): string {
  if (value.includes('"')) {
    throw new SandboxConfigError(
      "SANDBOX_CONFIG_INVALID",
      `Path cannot be used in a regex rule: ${value}`,
    );
  }
  return value.replace(/[.[\]{}()*+?^$|\\]/g, "\\$&");
}

export function isInside(path: string, root: string): boolean {
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

// What the profile grants read and write, resolved once: the builder and the placement check
// must agree on it.
async function resolveReadWrite(input: {
  config: SandboxConfig;
  home: string;
  paseoHome: string;
  providers: ProviderSandboxPaths[];
  fs: SandboxFilesystem;
}) {
  const { fs, home } = input;
  const all = (paths: string[]) => Promise.all(paths.map((path) => fs.resolve(path)));
  const [stateDirs, families, shared, system, write] = await Promise.all([
    all(input.providers.flatMap((provider) => provider.stateDirs)),
    all(input.providers.flatMap((provider) => provider.stateFileFamilies)),
    all(SHARED_READ_WRITE.map((name) => `${home}/${name}`)),
    all([...SYSTEM_READ_WRITE]),
    all(input.config.write.map((entry) => expandHome(entry, home))),
  ]);
  const paseoHome = await fs.resolve(input.paseoHome);
  return {
    dirs: [paseoHome, ...stateDirs, ...shared, ...system],
    families,
    write,
    roots: [paseoHome, ...stateDirs, ...shared, ...system, ...write],
  };
}

export async function buildSeatbeltProfile(input: SeatbeltProfileInput): Promise<SeatbeltProfile> {
  const { config, home, fs } = input;
  const warnings: string[] = [];
  const rules: string[] = [];
  const rule = (text: string) => rules.push(text);
  const q = quoteSeatbeltPath;
  const homeReal = await fs.resolve(home);
  const resolveEntries = (entries: string[]) =>
    Promise.all(entries.map((entry) => fs.resolve(expandHome(entry, home))));
  const target = (path: string, kind: PathKind) =>
    kind === "file" ? `(literal ${q(path)})` : `(subpath ${q(path)})`;

  const readWrite = await resolveReadWrite(input);
  const readEntries = await resolveEntries(config.read);
  const launcherReads = await Promise.all(
    (input.launcherReads ?? []).map((path) => fs.resolve(path)),
  );
  const denyEntries = await resolveEntries(config.deny);
  const configFile = await fs.resolve(input.configFile);
  const alwaysRead = await Promise.all(ALWAYS_READ.map((name) => fs.resolve(`${home}/${name}`)));
  const keychains = await fs.resolve(`${home}/Library/Keychains`);

  const grantedRoots = [...readWrite.roots, ...readEntries, ...launcherReads, configFile];
  // Seatbelt matches a grant against the directory's own realpath, so a symlink inside it that
  // resolves elsewhere stays denied. Report it rather than granting the target: one config
  // directory can hold links into a whole dotfiles repository. Reads are open outside $HOME, so
  // only a write grant needs to hear about a target that is ungranted anywhere.
  const warnDeniedSymlinks = async (dir: string, kind: PathKind, scope: "read" | "write") => {
    if (kind !== "dir") return;
    for (const entry of await fs.symlinks(dir)) {
      const resolved = await fs.resolve(entry);
      if (grantedRoots.some((root) => isInside(resolved, root))) continue;
      if (scope === "read" && !isInside(resolved, homeReal)) continue;
      warnings.push(
        `${dir} contains a symlink to ${resolved}, which stays denied; add the target to read or write.`,
      );
    }
  };

  rule("(version 1)");
  rule("(allow default)");
  rule("(deny file-write*)");
  rule(`(deny file-read* (subpath ${q(homeReal)}))`);
  // Node's realpathSync lstats arbitrary ancestors; content stays denied.
  rule(`(allow file-read-metadata (subpath ${q(homeReal)}))`);

  // Directory listing for pickers: $HOME and the ancestors of every allowed path, entry names
  // only.
  const listed = new Set<string>([homeReal]);
  for (const allowed of [...readWrite.roots, ...readEntries, ...launcherReads, configFile]) {
    for (
      let dir = dirname(allowed);
      isInside(dir, homeReal) && !listed.has(dir);
      dir = dirname(dir)
    ) {
      listed.add(dir);
    }
  }
  for (const dir of [...listed].sort()) rule(`(allow file-read-data (literal ${q(dir)}))`);

  for (const path of readWrite.dirs) rule(`(allow file-read* file-write* (subpath ${q(path)}))`);
  for (const family of readWrite.families) {
    rule(`(allow file-read* file-write* (literal ${q(family)}))`);
    rule(
      `(allow file-read* file-write* (regex #"^${escapeRegexLiteral(family)}(\\.[^/]*)?(/.*)?$"))`,
    );
  }
  for (const path of readWrite.write) {
    const kind = await fs.kind(path);
    rule(`(allow file-read* file-write* ${target(path, kind)})`);
    await warnDeniedSymlinks(path, kind, "write");
  }

  rule(`(allow file-read* (literal ${q(configFile)}))`);
  for (const path of alwaysRead) rule(`(allow file-read* (literal ${q(path)}))`);
  for (const binary of input.providerBinaries) {
    if (readWrite.roots.some((root) => isInside(binary.realPath, root))) {
      warnings.push(
        `Ignoring ${binary.command} at ${binary.realPath}: it sits in a writable directory, where an agent could replace it.`,
      );
      continue;
    }
    rule(`(allow file-read* (literal ${q(binary.realPath)}))`);
    for (const dir of binary.installDirs) {
      rule(`(allow file-read* (subpath ${q(await fs.resolve(dir))}))`);
    }
  }
  for (const path of launcherReads) {
    rule(`(allow file-read* ${target(path, await fs.kind(path))})`);
  }
  for (const entry of readEntries) {
    const kind = await fs.kind(entry);
    rule(`(allow file-read* ${target(entry, kind)})`);
    await warnDeniedSymlinks(entry, kind, "read");
  }

  for (const path of SYSTEM_READ_WRITE) rule(`(allow file-write* (subpath ${q(path)}))`);
  for (const device of DEVICE_LITERALS) rule(`(allow file-write* (literal ${q(device)}))`);
  rule(`(allow file-write* (subpath "/dev/fd"))`);
  rule(`(allow file-write* (regex #"^/dev/ttys[0-9]+$"))`);

  if (config.allowKeychain) {
    for (const path of [keychains, "/Library/Keychains"]) {
      rule(`(allow file-read* file-write* (subpath ${q(path)}))`);
    }
  }

  // Last, so a deny always wins.
  for (const entry of denyEntries) {
    rule(`(deny file-read* file-write* ${target(entry, await fs.kind(entry))})`);
  }

  return {
    profile: `${rules.join("\n")}\n`,
    hash: sandboxConfigHash(config, home),
    warnings,
  };
}

/**
 * The config file's own path and every parent must be out of reach of the sandbox. Seatbelt
 * checks a rename against the renamed directory's own path, so a writable ancestor would let an
 * agent move the folder and replace the file.
 */
export async function assertConfigPlacement(input: {
  configFile: string;
  paseoHome: string;
  config: SandboxConfig;
  providers: ProviderSandboxPaths[];
  home: string;
  fs: SandboxFilesystem;
}): Promise<void> {
  const file = await input.fs.resolve(input.configFile);
  const { roots } = await resolveReadWrite(input);
  const hit = roots.find((root) => isInside(file, root));
  if (hit) {
    throw new SandboxConfigError(
      "SANDBOX_CONFIG_UNSAFE",
      `${file} is inside ${hit}, which sandboxed processes can write. Move sandbox.json out of it (default: ~/.config/paseo/sandbox.json).`,
    );
  }
}

// Absolute paths only: the quoting is for Seatbelt string literals.
function quoteSeatbeltPath(path: string): string {
  if (!isAbsolute(path)) {
    throw new SandboxConfigError("SANDBOX_CONFIG_INVALID", `Path is not absolute: ${path}`);
  }
  return quoteSeatbeltString(path);
}
