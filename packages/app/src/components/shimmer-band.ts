import type { RefCallback } from "react";
import type { View as NativeView } from "react-native";

const noopRef: RefCallback<NativeView> = () => {};

export function getShimmerBandMaskStyle(_peakWidth: number): object {
  return {};
}

// Native draws the tool call shimmer through MaskedView in message.tsx.
export function useShimmerBandAnimationRefs(_input: {
  trackStart: number;
  trackEnd: number;
  durationMs: number;
}): { bandRef: RefCallback<NativeView>; contentRef: RefCallback<NativeView> } {
  return { bandRef: noopRef, contentRef: noopRef };
}
