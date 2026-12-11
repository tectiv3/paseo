// DIAG(timeline-wedge): remove after 2026-12-31. Read-only paint probe for the "session loads,
// flashes its contents, then disappears" report. The first trace proved the data flow reaches
// `ready` and mounts its rows, so what is left to answer is where the pixels went: off-screen,
// transparent, clipped, or covered. Nothing here writes to the DOM, the styles, or the scroll
// position; every line goes through `timelineDiag`, which uses `console.warn` because that is what
// the desktop main process forwards on.
import { useEffect, useRef } from "react";
import { timelineDiag } from "@/timeline/timeline-diag";

const PROBE_EVENT = "paint-probe";
const SCROLL_WINDOW_MS = 10_000;
const MAX_ANCESTORS = 8;
const MAX_VALUE_CHARS = 60;
const MAX_OVERLAYS = 8;
const OVERLAY_TEST_ID_PATTERN = /overlay|loading|spinner|initial|fill|archiv/i;

const PROBE_SCHEDULE = [
  { phase: "immediate", delayMs: 0 },
  { phase: "t+1s", delayMs: 1_000 },
  { phase: "t+5s", delayMs: 5_000 },
] as const;

// The transitions that turn a mounted row into an invisible one, in CSS property names.
const PAINT_PROPERTIES = {
  opacity: "opacity",
  transform: "transform",
  visibility: "visibility",
  contentVisibility: "content-visibility",
  display: "display",
  overflow: "overflow",
  clipPath: "clip-path",
  zIndex: "z-index",
  position: "position",
  backgroundColor: "background-color",
} as const;

interface ElementFacts {
  tag: string;
  testId: string | null;
  rowId: string | null;
  virtualIndex: string | null;
  rect: BoxFacts | null;
  position: string;
  zIndex: string;
  display: string;
  opacity: string;
  visibility: string;
  background: string;
  pointerEvents: string;
}

interface BoxFacts {
  x: number;
  y: number;
  width: number;
  height: number;
  top: number;
  bottom: number;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

function truncate(value: string): string {
  return value.length > MAX_VALUE_CHARS ? `${value.slice(0, MAX_VALUE_CHARS)}…` : value;
}

function readBox(element: Element): BoxFacts {
  const rect = element.getBoundingClientRect();
  return {
    x: round(rect.x),
    y: round(rect.y),
    width: round(rect.width),
    height: round(rect.height),
    top: round(rect.top),
    bottom: round(rect.bottom),
  };
}

function readStyle(element: Element, property: keyof typeof PAINT_PROPERTIES): string {
  return truncate(window.getComputedStyle(element).getPropertyValue(PAINT_PROPERTIES[property]));
}

function readPaintStyles(element: Element): Record<keyof typeof PAINT_PROPERTIES, string> {
  const style = window.getComputedStyle(element);
  const read = (property: string) => truncate(style.getPropertyValue(property));
  const styles = {} as Record<keyof typeof PAINT_PROPERTIES, string>;
  for (const key of Object.keys(PAINT_PROPERTIES) as (keyof typeof PAINT_PROPERTIES)[]) {
    styles[key] = read(PAINT_PROPERTIES[key]);
  }
  return styles;
}

function describeElement(element: Element): ElementFacts {
  return {
    tag: element.tagName.toLowerCase(),
    testId: element.getAttribute("data-testid"),
    rowId: element.getAttribute("data-history-row-id"),
    virtualIndex: element.getAttribute("data-index"),
    rect: readBox(element),
    position: readStyle(element, "position"),
    zIndex: readStyle(element, "zIndex"),
    display: readStyle(element, "display"),
    opacity: readStyle(element, "opacity"),
    visibility: readStyle(element, "visibility"),
    background: readStyle(element, "backgroundColor"),
    pointerEvents: truncate(window.getComputedStyle(element).pointerEvents),
  };
}

/** The nearest labelled ancestors of a hit-tested element, so an unnamed overlay still names itself. */
function readHitLabels(element: Element, limit = 4): string[] {
  const labels: string[] = [];
  let current: Element | null = element;
  while (current && labels.length < limit) {
    const testId = current.getAttribute("data-testid");
    if (testId) labels.push(`testid:${testId}`);
    else if (current.id) labels.push(`id:${current.id}`);
    current = current.parentElement;
  }
  return labels;
}

/**
 * The scroll owner is found by walking up from a mounted row, not by matching a class: the row
 * chain survives a restyle, a guessed selector does not.
 */
function findScrollOwner(start: Element | null): { element: HTMLElement; depth: number } | null {
  let element: Element | null = start;
  let depth = 0;
  while (element) {
    if (element instanceof HTMLElement) {
      const overflowY = window.getComputedStyle(element).getPropertyValue("overflow-y");
      const isScrollable = overflowY === "auto" || overflowY === "scroll";
      if (isScrollable && element.scrollHeight > element.clientHeight) {
        return { element, depth };
      }
    }
    element = element.parentElement;
    depth += 1;
  }
  return null;
}

function readOverlays(): Record<string, unknown>[] {
  const overlays: Record<string, unknown>[] = [];
  for (const element of document.querySelectorAll("[data-testid]")) {
    const testId = element.getAttribute("data-testid") ?? "";
    if (!OVERLAY_TEST_ID_PATTERN.test(testId)) continue;
    if (overlays.length >= MAX_OVERLAYS) break;
    const style = window.getComputedStyle(element);
    const box = readBox(element);
    overlays.push({
      testId,
      rect: box,
      position: truncate(style.getPropertyValue("position")),
      zIndex: truncate(style.getPropertyValue("z-index")),
      opacity: truncate(style.getPropertyValue("opacity")),
      visibility: truncate(style.getPropertyValue("visibility")),
      display: truncate(style.getPropertyValue("display")),
      background: truncate(style.getPropertyValue("background-color")),
      pointerEvents: truncate(style.pointerEvents),
      coversViewport: box.width > 0 && box.height > 0,
    });
  }
  return overlays;
}

function readHitPoints(container: Element | null): Record<string, unknown>[] {
  if (!container) return [];
  const box = container.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return [];
  const centerX = box.x + box.width / 2;
  const fractions = [
    { at: "center", fraction: 0.5 },
    { at: "upper", fraction: 0.15 },
    { at: "middle", fraction: 0.3 },
    { at: "lower", fraction: 0.85 },
  ];
  return fractions.map(({ at, fraction }) => {
    const x = centerX;
    const y = box.y + box.height * fraction;
    const hit = document.elementFromPoint(x, y);
    return {
      at,
      x: round(x),
      y: round(y),
      hit: hit ? describeElement(hit) : null,
      hitLabels: hit ? readHitLabels(hit) : [],
    };
  });
}

function readRowAncestors(start: Element | null): Record<string, unknown>[] {
  const chain: Record<string, unknown>[] = [];
  let current: Element | null = start;
  while (current && chain.length < MAX_ANCESTORS) {
    chain.push({
      depth: chain.length,
      tag: current.tagName.toLowerCase(),
      testId: current.getAttribute("data-testid"),
      id: current.id || null,
      styles: readPaintStyles(current),
      rect: readBox(current),
    });
    current = current.parentElement;
  }
  return chain;
}

function readSampledRows(rows: Element[]): Record<string, unknown> {
  if (rows.length === 0) return { count: 0, first: null, last: null, middle: [] };
  const middleIndexes = [0.25, 0.5, 0.75]
    .map((fraction) => Math.min(rows.length - 1, Math.round((rows.length - 1) * fraction)))
    .filter((index, position, all) => all.indexOf(index) !== position);
  return {
    count: rows.length,
    first: describeElement(rows[0]),
    last: rows.length > 1 ? describeElement(rows[rows.length - 1]) : null,
    middle: middleIndexes.map((index) => {
      const row = rows[index];
      return row ? describeElement(row) : null;
    }),
  };
}

export function buildPaintProbePayload(input: {
  agentId: string;
  phase: string;
  elapsedMs: number;
  probeRoot: HTMLElement | null;
  /** Reveal facts sampled at emit time; the cover and the transcript opacity are driven by them. */
  pagination?: Record<string, unknown> | null;
}): Record<string, unknown> {
  const rows = input.probeRoot
    ? Array.from(input.probeRoot.querySelectorAll("[data-history-row-id]"))
    : [];
  const scrollOwner = findScrollOwner(rows[0] ?? input.probeRoot);
  const container = scrollOwner?.element ?? input.probeRoot;
  return {
    agentId: input.agentId,
    phase: input.phase,
    elapsedMs: Math.round(input.elapsedMs),
    pagination: input.pagination ?? null,
    viewport: {
      devicePixelRatio: window.devicePixelRatio,
      documentScrollTop: document.scrollingElement?.scrollTop ?? null,
      innerHeight: window.innerHeight,
    },
    scrollContainer: container
      ? {
          found: true,
          fromRowDepth: scrollOwner?.depth ?? null,
          identity: {
            tag: container.tagName.toLowerCase(),
            id: container.id || null,
            testId: container.getAttribute("data-testid"),
          },
          isProbeRoot: container === input.probeRoot,
          scrollTop: round(container.scrollTop),
          scrollLeft: round(container.scrollLeft),
          scrollHeight: round(container.scrollHeight),
          clientHeight: round(container.clientHeight),
          scrollWidth: round(container.scrollWidth),
          clientWidth: round(container.clientWidth),
          rect: readBox(container),
          styles: readPaintStyles(container),
        }
      : { found: false, fromRowDepth: null, identity: null, isProbeRoot: false },
    rows: readSampledRows(rows),
    rowAncestors: readRowAncestors(rows[0] ?? input.probeRoot),
    hitPoints: readHitPoints(container),
    overlays: readOverlays(),
  };
}

export interface TimelinePaintProbeInput {
  agentId: string;
  /** Flips true once the agent's viewed timeline reaches `timelineStatus === "ready"`. */
  active: boolean;
  getProbeRoot: () => HTMLElement | null;
  /**
   * Reads the initial-fill reveal state: `historyStartPagination` status/visible plus the
   * geometry that feeds it (`isReady`, `isUnderfilled`). Those five values decide whether the
   * panel's opaque cover and this viewport's opacity ever lift, so a blank transcript names one
   * of them instead of reading as "no rows".
   */
  readPagination?: () => Record<string, unknown>;
}

/**
 * Fires the probe on activation, at +1s and +5s, then on every coalesced scroll event for 10s.
 * Scroll events are coalesced per animation frame: measuring computed styles forces layout, and
 * doing that synchronously inside every scroll event would stall the very frames being measured.
 */
export function useTimelinePaintProbe(input: TimelinePaintProbeInput): void {
  const { agentId, active } = input;
  const getProbeRootRef = useRef(input.getProbeRoot);
  getProbeRootRef.current = input.getProbeRoot;
  const readPaginationRef = useRef(input.readPagination);
  readPaginationRef.current = input.readPagination;

  useEffect(() => {
    if (!active) return;
    if (typeof document === "undefined" || typeof window === "undefined") return;
    const startedAt = performance.now();
    const timers: ReturnType<typeof setTimeout>[] = [];
    let firstFrame: number | null = null;
    let scrollFrame: number | null = null;
    let lastScrollTarget: Element | null = null;
    let stopped = false;

    const emit = (phase: string, extra: Record<string, unknown> = {}): void => {
      if (stopped) return;
      const elapsedMs = performance.now() - startedAt;
      let payload: Record<string, unknown>;
      try {
        payload = buildPaintProbePayload({
          agentId,
          phase,
          elapsedMs,
          probeRoot: getProbeRootRef.current(),
          pagination: readPaginationRef.current?.() ?? null,
        });
      } catch (error) {
        // DIAG(timeline-wedge): a probe that throws must not take the timeline with it.
        payload = { agentId, phase, elapsedMs, failed: true, error: String(error) };
      }
      timelineDiag(PROBE_EVENT, { ...payload, ...extra });
    };

    const onScroll = (event: Event): void => {
      lastScrollTarget = event.target instanceof Element ? event.target : null;
      if (scrollFrame !== null) return;
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = null;
        const target = lastScrollTarget;
        emit("scroll", {
          scrollTarget: target
            ? {
                tag: target.tagName.toLowerCase(),
                testId: target.getAttribute("data-testid"),
                scrollTop: target instanceof HTMLElement ? round(target.scrollTop) : null,
              }
            : null,
        });
      });
    };

    const stopScrollProbe = (): void => {
      document.removeEventListener("scroll", onScroll, true);
      if (scrollFrame !== null) {
        window.cancelAnimationFrame(scrollFrame);
        scrollFrame = null;
      }
      timelineDiag(`${PROBE_EVENT}:scroll-window-closed`, {
        agentId,
        elapsedMs: Math.round(performance.now() - startedAt),
      });
    };

    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    timers.push(setTimeout(stopScrollProbe, SCROLL_WINDOW_MS));
    for (const entry of PROBE_SCHEDULE) {
      if (entry.delayMs === 0) {
        firstFrame = window.requestAnimationFrame(() => {
          firstFrame = null;
          emit(entry.phase);
        });
        continue;
      }
      timers.push(setTimeout(() => emit(entry.phase), entry.delayMs));
    }

    return () => {
      stopped = true;
      document.removeEventListener("scroll", onScroll, true);
      for (const timer of timers) clearTimeout(timer);
      if (firstFrame !== null) window.cancelAnimationFrame(firstFrame);
      if (scrollFrame !== null) window.cancelAnimationFrame(scrollFrame);
    };
  }, [active, agentId]);
}
