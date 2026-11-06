import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

export interface ChatBackground {
  /** `data:` URI, the only source form RN `Image` takes on native, web, and Electron alike. */
  source: string;
}

export const MAX_CHAT_BACKGROUND_BYTES = 512 * 1024;
const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

// Kept out of the app-settings blob: that blob is rewritten whole on every settings change, and the
// image is up to 512 KB.
const STORAGE_KEY = "@paseo:chat-background";

let current: ChatBackground | null = null;
let hydration: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: ChatBackground | null): void {
  current = next;
  for (const listener of listeners) listener();
}

async function readStored(): Promise<void> {
  try {
    const source = await AsyncStorage.getItem(STORAGE_KEY);
    // A set that landed while the read was in flight wins over the stored value.
    if (source && current === null) publish({ source });
  } catch {
    // Storage failure reads as "no background".
  }
}

function hydrate(): void {
  hydration ??= readStored();
}

function subscribe(listener: () => void): () => void {
  hydrate();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useChatBackground(): ChatBackground | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

export async function setChatBackground(input: {
  mimeType: string;
  base64: string;
  byteLength: number;
}): Promise<void> {
  if (!ALLOWED_MIME_TYPES.has(input.mimeType)) throw new Error("Use a PNG, JPEG or WebP image");
  if (input.byteLength > MAX_CHAT_BACKGROUND_BYTES)
    throw new Error("Image must be 512 KB or smaller");
  const source = `data:${input.mimeType};base64,${input.base64}`;
  await AsyncStorage.setItem(STORAGE_KEY, source);
  publish({ source });
}

export async function clearChatBackground(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEY);
  publish(null);
}
