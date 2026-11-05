import React, { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { page } from "vitest/browser";
import { View } from "react-native";
import { lightTheme } from "@/styles/theme";
import { ChatBackdrop } from "./chat-backdrop";
import type { ChatBackground } from "./use-chat-background";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// 8x8 solid #ff0000. Flat and lossless, so the scrim's composite is arithmetic rather than a
// guess about photo content.
const RED_IMAGE = `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC`;
const BACKDROP: ChatBackground = { source: RED_IMAGE, revision: 1 };

const WIDTH = 200;
const HEIGHT = 120;
const SURFACE_STYLE = { width: WIDTH, height: HEIGHT, backgroundColor: lightTheme.colors.surface0 };
// A block of the muted token painted after the backdrop: the pixel it lands on is the muted text
// colour wherever the backdrop sits under it.
const MUTED_STYLE = {
  width: 40,
  height: 40,
  marginTop: 20,
  marginLeft: 20,
  backgroundColor: lightTheme.colors.foregroundMuted,
};
const MUTED_BLOCK = { x: 30, y: 30 };
const BACKDROP_ONLY = { x: WIDTH - 10, y: HEIGHT - 10 };

type Pixel = [number, number, number];

function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance([red, green, blue]: Pixel): number {
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

function contrastRatio(foreground: Pixel, background: Pixel): number {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter! + 0.05) / (darker! + 0.05);
}

async function readPixels(element: Element, points: { x: number; y: number }[]) {
  const base64 = await page.screenshot({ element, save: false });
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("2d canvas unavailable");
  context.drawImage(bitmap, 0, 0);
  // Element screenshots come back in device pixels; the points are in CSS pixels.
  const scale = bitmap.width / element.clientWidth;
  return points.map(({ x, y }) => {
    const { data } = context.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1);
    return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0] as Pixel;
  });
}

/** The chat root's shape: an opaque surface, the backdrop behind it, stream rows after it. */
function ChatSurface({
  background,
  children,
}: {
  background: ChatBackground | null;
  children?: ReactNode;
}) {
  return (
    <View style={SURFACE_STYLE}>
      {background ? <ChatBackdrop background={background} /> : null}
      {children}
    </View>
  );
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = `display:flex;width:${WIDTH}px;height:${HEIGHT}px`;
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

// The image decodes asynchronously, so the first frames are still the bare surface.
async function waitForBackdrop(): Promise<Pixel> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const [backdrop] = await readPixels(host.firstElementChild!, [BACKDROP_ONLY]);
    if (backdrop && backdrop[1] < 250) return backdrop;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  throw new Error("chat backdrop never painted");
}

describe("chat backdrop", () => {
  it("paints the host image under the stream, washed by the theme scrim", async () => {
    act(() =>
      root.render(
        <ChatSurface background={BACKDROP}>
          <View style={MUTED_STYLE} />
        </ChatSurface>,
      ),
    );

    const backdrop = await waitForBackdrop();
    const [, muted] = await readPixels(host.firstElementChild!, [BACKDROP_ONLY, MUTED_BLOCK]);

    // 0.9 of surface0 (#ffffff) over the red image: the image shows through, but only as a wash.
    expect(backdrop[0]).toBe(255);
    expect(Math.abs(backdrop[1] - 230)).toBeLessThanOrEqual(3);
    expect(Math.abs(backdrop[2] - 230)).toBeLessThanOrEqual(3);

    // Content painted after the backdrop wins the paint order, so rows sit above the image.
    expect(muted).toEqual([113, 113, 122]);

    const scrim = host.firstElementChild!.firstElementChild!.lastElementChild as HTMLElement;
    const expectedScrim = document.createElement("div");
    expectedScrim.style.backgroundColor = lightTheme.colors.chatBackgroundScrim;
    expect(getComputedStyle(scrim).backgroundColor).toBe(expectedScrim.style.backgroundColor);

    // The scrim's floor over the worst-case image is 3:1, not 4.5:1: see CHAT_BACKGROUND_SCRIM_ALPHA
    // in styles/theme.ts for why a 4.5:1 wash would hide the image.
    expect(contrastRatio(muted!, backdrop!)).toBeGreaterThan(3);
  });

  it("mounts nothing when the host has no background", () => {
    act(() => root.render(<ChatSurface background={null} />));
    expect(host.firstElementChild!.childElementCount).toBe(0);
  });
});
