import { readFile } from "node:fs/promises";
import path from "node:path";

import { ensurePrivateFile, writePrivateFileAtomicSync } from "../private-files.js";
import type { ApnsKey, ApnsKeys } from "./apns-client.js";
import { liveActivityDir } from "./paths.js";

const APNS_KEY_FILE = "apns-key.json";

async function readJson(filePath: string): Promise<unknown> {
  try {
    const raw = await readFile(filePath, "utf8");
    ensurePrivateFile(filePath);
    return JSON.parse(raw);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * New format {version:2, keys:{development?, production?}}; the old single-key format
 * ({teamId, keyId, p8}) counted for both environments.
 */
export async function loadKeys(dir: string = liveActivityDir()): Promise<ApnsKeys> {
  const raw = (await readJson(path.join(dir, APNS_KEY_FILE))) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object") return {};
  const one = (v: unknown): ApnsKey | undefined => {
    const k = v as Partial<ApnsKey> | null;
    return k &&
      typeof k.teamId === "string" &&
      typeof k.keyId === "string" &&
      typeof k.p8 === "string"
      ? { teamId: k.teamId, keyId: k.keyId, p8: k.p8 }
      : undefined;
  };
  const legacy = one(raw);
  if (legacy) return { development: legacy, production: legacy };
  const keys = (raw.keys ?? {}) as Record<string, unknown>;
  const result: ApnsKeys = {};
  const dev = one(keys.development),
    prod = one(keys.production);
  if (dev) result.development = dev;
  if (prod) result.production = prod;
  return result;
}

export function saveKeys(keys: ApnsKeys, dir: string = liveActivityDir()): void {
  writePrivateFileAtomicSync(
    path.join(dir, APNS_KEY_FILE),
    JSON.stringify({ version: 2, keys }, null, 2) + "\n",
  );
}
