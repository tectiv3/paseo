import { useCallback, useLayoutEffect, useRef, type RefCallback } from "react";
import type { View as NativeView } from "react-native";
import { useRetainedPanelActive } from "@/components/retained-panel";

// Alpha profile of the moving highlight. The band carries it as a static mask, so the browser
// rasterises it once and only the band's transform changes per frame.
const SHIMMER_BAND_MASK =
  "linear-gradient(90deg, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.45) 24%, #000 40%, #000 60%, rgba(0, 0, 0, 0.45) 76%, rgba(0, 0, 0, 0) 100%)";

export function getShimmerBandMaskStyle(peakWidth: number): object {
  return {
    maskImage: SHIMMER_BAND_MASK,
    WebkitMaskImage: SHIMMER_BAND_MASK,
    maskSize: `${peakWidth}px 100%`,
    WebkitMaskSize: `${peakWidth}px 100%`,
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskPosition: "0 0",
    WebkitMaskPosition: "0 0",
  };
}

function useElementRef(): [React.RefObject<HTMLElement | null>, RefCallback<NativeView>] {
  const element = useRef<HTMLElement | null>(null);
  const setElement = useCallback((instance: NativeView | null) => {
    element.current = instance instanceof HTMLElement ? instance : null;
  }, []);
  return [element, setElement];
}

/**
 * Sweeps a masked band across the row while its content slides the opposite way, so the text
 * stays put and only the highlight moves. Both sides are transform animations, which Chromium
 * runs on the compositor: animating `background-position` instead repaints and re-rasterises the
 * text every frame.
 */
export function useShimmerBandAnimationRefs(input: {
  trackStart: number;
  trackEnd: number;
  durationMs: number;
}): { bandRef: RefCallback<NativeView>; contentRef: RefCallback<NativeView> } {
  const { trackStart, trackEnd, durationMs } = input;
  // Element animations, unlike CSS ones, keep ticking under a display:none retained panel.
  const active = useRetainedPanelActive();
  const [band, bandRef] = useElementRef();
  const [content, contentRef] = useElementRef();

  useLayoutEffect(() => {
    const bandElement = band.current;
    const contentElement = content.current;
    if (!active || !bandElement || !contentElement) {
      return;
    }
    const timing: KeyframeAnimationOptions = {
      duration: durationMs,
      easing: "linear",
      iterations: Number.POSITIVE_INFINITY,
    };
    const bandAnimation = bandElement.animate(
      { transform: [`translateX(${trackStart}px)`, `translateX(${trackEnd}px)`] },
      timing,
    );
    const contentAnimation = contentElement.animate(
      { transform: [`translateX(${-trackStart}px)`, `translateX(${-trackEnd}px)`] },
      timing,
    );
    // The two halves must agree on phase or the text visibly drifts inside the band.
    const startTime = document.timeline.currentTime;
    bandAnimation.startTime = startTime;
    contentAnimation.startTime = startTime;
    return () => {
      bandAnimation.cancel();
      contentAnimation.cancel();
    };
  }, [active, band, content, durationMs, trackEnd, trackStart]);

  return { bandRef, contentRef };
}
