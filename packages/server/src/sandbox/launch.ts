import { execFile } from "node:child_process";
import { access, constants, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  readSandboxConfig,
  SandboxConfigError,
  sandboxConfigPath,
  stripSandboxEnv,
} from "./sandbox-config.js";
import { SANDBOX_ENV, SANDBOX_HASH_ENV } from "./sandbox-state.js";
import { PS_HELPER_ENV } from "./process-table-command.js";

const execFileAsync = promisify(execFile);

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

export interface SandboxLaunch {
  command: string;
  args: string[];
  env: NodeJS.ProcessEnv;
  hash: string;
  warnings: string[];
}

export interface PrepareSandboxLaunchInput {
  paseoHome: string;
  command: string;
  args: string[];
  /** The launcher's own environment: the only environment the profile is derived from. */
  env: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  sandboxExec?: string;
  home?: string;
}

async function findOnPath(command: string, pathValue: string | undefined): Promise<string | null> {
  for (const dir of (pathValue ?? "").split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const candidate = join(dir, command);
    try {
      await access(candidate, constants.X_OK);
      return await realpath(candidate);
    } catch {
      // not in this directory
    }
  }
  return null;
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

// The server package: its `native/` helpers sit beside `src/` and `dist/`.
async function serverPackageRoot(): Promise<string> {
  for (
    let dir = dirname(fileURLToPath(import.meta.url));
    dir !== dirname(dir);
    dir = dirname(dir)
  ) {
    if (await exists(join(dir, "native"))) return dir;
  }
  throw new SandboxConfigError(
    "SANDBOX_UNAVAILABLE",
    "Cannot locate the @getpaseo/server package root.",
  );
}

/**
 * The stand-in for the setuid /bin/ps. Required: without it no terminal can start inside the
 * sandbox, and a daemon that quietly lacks terminals is worse than one that refuses to start.
 */
async function resolvePsHelper(root: string): Promise<string> {
  const helper = unpackedAsarPath(join(root, "native", "paseo-ps"));
  if (!(await exists(helper))) {
    throw new SandboxConfigError(
      "SANDBOX_UNAVAILABLE",
      `${helper} is missing. Build it with: npm run build:server`,
    );
  }
  return realpath(helper);
}

/**
 * Electron's fs shim reports files inside app.asar as present, but they cannot be executed:
 * spawn fails with ENOTDIR. A packaged app ships executables beside the archive instead.
 */
export function unpackedAsarPath(path: string): string {
  return path.replace(`.asar${sep}`, `.asar.unpacked${sep}`);
}

// Everything the daemon reads to start: its runtime, its code and its dependencies. Every
// ancestor's node_modules is included because a workspace hoists them to the repository root.
async function launcherReadPaths(command: string, root: string, helper: string): Promise<string[]> {
  const reads = [helper, root];
  const commandPath = isAbsolute(command) ? command : await findOnPath(command, process.env.PATH);
  if (commandPath) reads.push(await realpath(commandPath).catch(() => commandPath));
  for (let dir = root; dir !== dirname(dir); dir = dirname(dir)) {
    const modules = join(dir, "node_modules");
    if (await exists(modules)) reads.push(await realpath(modules));
  }
  return reads;
}

/**
 * The command the daemon is started with when `sandbox.json` enables the sandbox, or null when it
 * does not. Throws a SandboxConfigError (SANDBOX_UNAVAILABLE, SANDBOX_CONFIG_UNSAFE,
 * SANDBOX_PROFILE_INVALID) rather than starting unsandboxed: a user who turned it on expects it.
 */
export async function prepareSandboxLaunch(
  input: PrepareSandboxLaunchInput,
): Promise<SandboxLaunch | null> {
  const home = input.home ?? homedir();
  const configFile = sandboxConfigPath(input.env, home);
  const config = await readSandboxConfig(configFile);
  if (!config.enabled) return null;

  const platform = input.platform ?? process.platform;
  const sandboxExec = input.sandboxExec ?? SANDBOX_EXEC;
  const available =
    platform === "darwin" &&
    (await access(sandboxExec, constants.X_OK).then(
      () => true,
      () => false,
    ));
  if (!available) {
    throw new SandboxConfigError(
      "SANDBOX_UNAVAILABLE",
      `The sandbox is enabled in ${configFile} but ${sandboxExec} is not available on this machine. Set "enabled": false to run without it.`,
    );
  }

  // Loaded only now: the CLI and desktop import this module on every start.
  const [{ collectProviderSandboxPaths }, { createSandboxFilesystem }, profileModule] =
    await Promise.all([
      import("./provider-sandbox-paths.js"),
      import("./sandbox-filesystem.js"),
      import("./seatbelt-profile.js"),
    ]);
  const fs = createSandboxFilesystem();
  const providers = collectProviderSandboxPaths({ env: input.env, platform });
  await profileModule.assertConfigPlacement({
    configFile,
    paseoHome: input.paseoHome,
    config,
    providers,
    home,
    fs,
  });

  const providerBinaries = [];
  for (const provider of providers) {
    if (!provider.command) continue;
    const realPath = await findOnPath(provider.command, input.env.PATH);
    if (realPath) {
      providerBinaries.push({
        command: provider.command,
        realPath,
        installDirs: provider.binaryInstallDirs,
      });
    }
  }
  const packageRoot = await serverPackageRoot();
  const psHelper = await resolvePsHelper(packageRoot);
  const built = await profileModule.buildSeatbeltProfile({
    launcherReads: await launcherReadPaths(input.command, packageRoot, psHelper),
    config,
    home,
    paseoHome: input.paseoHome,
    configFile,
    providers,
    providerBinaries,
    fs,
  });

  // A profile that fails here would otherwise fail in a background spawn with stdio ignored.
  try {
    await execFileAsync(sandboxExec, ["-p", built.profile, "/usr/bin/true"], { timeout: 10_000 });
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new SandboxConfigError(
      "SANDBOX_PROFILE_INVALID",
      `The sandbox profile was rejected by ${sandboxExec}: ${stderr || (error as Error).message}${
        /not permitted/i.test(stderr ?? "")
          ? " (sandbox-exec cannot nest: start the daemon from a shell outside Paseo terminals)"
          : ""
      }`,
    );
  }

  return {
    command: sandboxExec,
    args: ["-p", built.profile, input.command, ...input.args],
    env: {
      ...stripSandboxEnv(input.env),
      [SANDBOX_ENV]: "seatbelt",
      [SANDBOX_HASH_ENV]: built.hash,
      [PS_HELPER_ENV]: psHelper,
    },
    hash: built.hash,
    warnings: built.warnings,
  };
}
