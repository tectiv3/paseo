import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

import { writeFileAtomic } from "../server/atomic-file.js";
import { detectImageMimeType, MAX_IMAGE_BYTES } from "./image-bytes.js";

const BACKGROUND_TOO_LARGE_ERROR = "Background must be 512 KB or smaller";
const INVALID_IMAGE_ERROR = "Unsupported or invalid image file";

// The sidecar is the commit point: bytes are written first, then the sidecar
// that gives them a revision. `mimeType: null` records a cleared background, so
// the revision keeps advancing across a clear instead of restarting at 1.
const StoredBackgroundSchema = z.object({
  revision: z.number().int().nonnegative(),
  mimeType: z.string().nullable(),
});

export interface ChatBackgroundImage {
  data: string;
  mimeType: string;
}

export interface ChatBackgroundSnapshot {
  image: ChatBackgroundImage | null;
  revision: number;
}

// The host has exactly one background, so every set is a read-modify-write of
// the same two files. Serializing them keeps the revision monotonic and stops a
// slow save from pairing one client's bytes with another client's revision.
let inFlightWrite: Promise<unknown> = Promise.resolve();

/**
 * The only writer of the host-scoped chat background. The client owns image
 * acquisition; this boundary accepts bytes, validates them, and replaces
 * whatever was stored. Passing `data: null` clears the background.
 */
export async function setChatBackgroundImage(input: {
  paseoHome: string;
  data: string | null;
  mimeType?: string;
  revision?: number;
}): Promise<{ revision: number; mimeType: string | null }> {
  return serializeWrite(async () => {
    const stored = await readSidecar(input.paseoHome);
    const revision = Math.max(input.revision ?? 0, stored.revision + 1);

    if (input.data === null) {
      // Bytes and sidecar are removed in this order so an interrupted clear
      // leaves a sidecar pointing at bytes that are already gone, which reads
      // as "no background" instead of stale image data.
      await rm(bytesPath(input.paseoHome), { force: true });
      await writeFileAtomic(
        sidecarPath(input.paseoHome),
        JSON.stringify({ revision, mimeType: null }),
      );
      return { revision, mimeType: null };
    }

    const bytes = Buffer.from(input.data, "base64");
    const mimeType = validateImage(bytes);
    await writeFileAtomic(bytesPath(input.paseoHome), bytes);
    await writeFileAtomic(sidecarPath(input.paseoHome), JSON.stringify({ revision, mimeType }));
    return { revision, mimeType };
  });
}

/** Reads the stored background. A missing or corrupt store reads as `null`. */
export async function readChatBackgroundImage(input: {
  paseoHome: string;
}): Promise<ChatBackgroundSnapshot> {
  const stored = await readSidecar(input.paseoHome);
  if (!stored.mimeType) return { image: null, revision: stored.revision };

  let bytes: Buffer;
  try {
    bytes = await readFile(bytesPath(input.paseoHome));
  } catch {
    return { image: null, revision: stored.revision };
  }
  // Bytes that no longer validate are reported as absent rather than served:
  // the revision is what clients key their cache on, and it still differs from
  // the previous image.
  if (detectImageMimeType(bytes) === null || bytes.length > MAX_IMAGE_BYTES) {
    return { image: null, revision: stored.revision };
  }
  return {
    image: { data: bytes.toString("base64"), mimeType: stored.mimeType },
    revision: stored.revision,
  };
}

async function readSidecar(
  paseoHome: string,
): Promise<{ revision: number; mimeType: string | null }> {
  try {
    const parsed = StoredBackgroundSchema.safeParse(
      JSON.parse(await readFile(sidecarPath(paseoHome), "utf8")),
    );
    return parsed.success ? parsed.data : { revision: 0, mimeType: null };
  } catch {
    return { revision: 0, mimeType: null };
  }
}

function validateImage(bytes: Buffer): string {
  if (bytes.length === 0) throw new Error(INVALID_IMAGE_ERROR);
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error(BACKGROUND_TOO_LARGE_ERROR);
  const mimeType = detectImageMimeType(bytes);
  if (!mimeType) throw new Error(INVALID_IMAGE_ERROR);
  return mimeType;
}

function serializeWrite<T>(write: () => Promise<T>): Promise<T> {
  const next = inFlightWrite.catch(() => undefined).then(write);
  inFlightWrite = next.catch(() => undefined);
  return next;
}

function sidecarPath(paseoHome: string): string {
  return join(paseoHome, "appearance", "chat-background.json");
}

function bytesPath(paseoHome: string): string {
  return join(paseoHome, "appearance", "chat-background.bin");
}
