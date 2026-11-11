import type { View } from "react-native";
import { flushSync } from "react-dom";

/**
 * Re-measures the preview body whenever its rendered size changes, and applies the result before
 * the frame paints. The Markdown engine parses a row's first content on a promise, so the body
 * grows one commit after mount; `onLayout` would report that growth a frame too late, which shows
 * a clipped message with no fade and no Show more for one frame.
 */
export function observePreviewBody(node: View, measure: (height: number) => void): () => void {
  const element = node as unknown as HTMLElement;
  const observer = new ResizeObserver(() => {
    flushSync(() => measure(element.getBoundingClientRect().height));
  });
  observer.observe(element);
  return () => observer.disconnect();
}
