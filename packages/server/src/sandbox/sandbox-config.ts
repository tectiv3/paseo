import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { z } from "zod";
export { SANDBOX_ENV, SANDBOX_HASH_ENV } from "./sandbox-state.js";

// Bump when the generated profile's shape changes, so running instances are told to restart.
export const SANDBOX_PROFILE_FORMAT_VERSION = 1;

const SandboxPathSchema = z
  .string()
  .min(1)
  .refine((value) => value === "~" || value.startsWith("~/") || isAbsolute(value), {
    message: "must be absolute or start with ~/",
  })
  // A newline would end a Seatbelt string literal's line and a NUL would truncate it.
  // eslint-disable-next-line no-control-regex
  .refine((value) => !/[\u0000-\u001f]/.test(value), {
    message: "must not contain control characters",
  });

export const SandboxConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    write: z.array(SandboxPathSchema).default([]),
    read: z.array(SandboxPathSchema).default([]),
    deny: z.array(SandboxPathSchema).default([]),
    allowKeychain: z.boolean().default(true),
  })
  .strict();

export type SandboxConfig = z.infer<typeof SandboxConfigSchema>;

export class SandboxConfigError extends Error {
  constructor(
    readonly code:
      | "SANDBOX_CONFIG_INVALID"
      | "SANDBOX_CONFIG_UNSAFE"
      | "SANDBOX_UNAVAILABLE"
      | "SANDBOX_PROFILE_INVALID",
    message: string,
  ) {
    super(message);
    this.name = "SandboxConfigError";
  }
}

export function disabledSandboxConfig(): SandboxConfig {
  return SandboxConfigSchema.parse({});
}

/** `$XDG_CONFIG_HOME/paseo/sandbox.json`, from the launcher's own environment. */
export function sandboxConfigPath(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  const xdg = env.XDG_CONFIG_HOME?.trim();
  const base = xdg && isAbsolute(xdg) ? xdg : join(home, ".config");
  return join(base, "paseo", "sandbox.json");
}

/** A missing file means the sandbox is off. A file that cannot be parsed is an error, never off. */
export async function readSandboxConfig(file: string): Promise<SandboxConfig> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return disabledSandboxConfig();
    throw new SandboxConfigError(
      "SANDBOX_CONFIG_INVALID",
      `Cannot read ${file}: ${(error as Error).message}`,
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new SandboxConfigError(
      "SANDBOX_CONFIG_INVALID",
      `Cannot parse ${file}: ${(error as Error).message}`,
    );
  }
  const parsed = SandboxConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SandboxConfigError(
      "SANDBOX_CONFIG_INVALID",
      `Invalid ${file}: ${parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`,
    );
  }
  return parsed.data;
}

export function expandHome(value: string, home: string): string {
  if (value === "~") return home;
  return value.startsWith("~/") ? resolve(home, value.slice(2)) : value;
}

/**
 * Identifies the policy, from the normalized config and the profile format only. The generated
 * text depends on the launcher's PATH and the filesystem, so it would differ between a desktop
 * and a CLI start of the same config.
 */
export function sandboxConfigHash(config: SandboxConfig, home: string): string {
  const normalized = {
    format: SANDBOX_PROFILE_FORMAT_VERSION,
    enabled: config.enabled,
    allowKeychain: config.allowKeychain,
    write: config.write.map((entry) => expandHome(entry, home)).sort(),
    read: config.read.map((entry) => expandHome(entry, home)).sort(),
    deny: config.deny.map((entry) => expandHome(entry, home)).sort(),
  };
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex").slice(0, 16);
}

/** Inherited claims are never trusted: only the launcher sets them. */
export function stripSandboxEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean = { ...env };
  for (const key of Object.keys(clean)) {
    if (key.startsWith("PASEO_SANDBOX")) delete clean[key];
  }
  return clean;
}
