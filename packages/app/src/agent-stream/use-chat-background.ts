import { useEffect, useState } from "react";
import type { AppearanceBackgroundImage } from "@getpaseo/protocol/messages";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export interface ChatBackground {
  /** `data:` URI, the only source form RN `Image` takes on native, web, and Electron alike. */
  source: string;
  revision: number;
}

interface CachedBackground {
  revision: number;
  background: ChatBackground | null;
}

// The daemon's revision is the only thing that changes a stored background, so the built data URI
// is remembered per host by revision: a reconnect that reports the same revision hands back the
// same object, and the mounted `Image` keeps its source instead of decoding the bytes again.
const cachedByServerId = new Map<string, CachedBackground>();

function toChatBackground(input: {
  serverId: string;
  image: AppearanceBackgroundImage | null;
  revision: number;
}): ChatBackground | null {
  const cached = cachedByServerId.get(input.serverId);
  if (cached?.revision === input.revision) return cached.background;

  const background = input.image
    ? {
        source: `data:${input.image.mimeType};base64,${input.image.data}`,
        revision: input.revision,
      }
    : null;
  cachedByServerId.set(input.serverId, { revision: input.revision, background });
  return background;
}

interface BackgroundEntry {
  serverId: string;
  background: ChatBackground | null;
}

/**
 * Reads the host's chat background for the current connection. A failure of any kind reads as "no
 * background": appearance is never allowed to block or delay the timeline.
 */
export function useChatBackground(serverId: string): ChatBackground | null {
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const [entry, setEntry] = useState<BackgroundEntry | null>(null);

  useEffect(() => {
    if (!client || !isConnected) return;

    let cancelled = false;
    // A failed refetch keeps the image already on screen; only a host with nothing known yet
    // settles on "no background".
    const settleAsUnavailable = () => {
      if (cancelled) return;
      setEntry((current) =>
        current?.serverId === serverId ? current : { serverId, background: null },
      );
    };

    void (async () => {
      try {
        const payload = await client.getAppearanceBackground();
        if (cancelled) return;
        if (payload.error) {
          settleAsUnavailable();
          return;
        }
        setEntry({
          serverId,
          background: toChatBackground({
            serverId,
            image: payload.image,
            revision: payload.revision,
          }),
        });
      } catch {
        settleAsUnavailable();
      }
    })();

    return () => {
      cancelled = true;
    };
    // `isConnected` going false and true again is the reconnect: the effect re-runs and asks for
    // the background once for that connection.
  }, [client, isConnected, serverId]);

  // A host switch must not paint the previous host's image while the new fetch is in flight.
  return entry?.serverId === serverId ? entry.background : null;
}
