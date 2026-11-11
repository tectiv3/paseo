import type { View } from "react-native";

/**
 * Native reports a body size change through `onLayout`, which the preview already wires up, so
 * there is nothing extra to observe here.
 */
export function observePreviewBody(_node: View, _measure: (height: number) => void): () => void {
  return () => {};
}
