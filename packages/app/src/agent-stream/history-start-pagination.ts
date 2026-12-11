export const HISTORY_START_THRESHOLD_PX = 96;

export interface HistoryStartPaginationInput {
  distanceFromHistoryStart: number;
  isUnderfilled: boolean;
  hasOlderHistory: boolean;
  isLoadingOlderHistory: boolean;
  isReady: boolean;
  progressKey: string | null;
}

export interface HistoryStartPaginationState {
  status: "dormant" | "ready" | "loading" | "settling" | "failed";
  visible: boolean;
}

export function isHistoryStartLoadingOperation(state: HistoryStartPaginationState): boolean {
  return state.status === "loading" || state.status === "settling";
}

/** Owns one pagination operation, including the initial viewport reveal. */
export function createHistoryStartPagination(input: {
  initiallyVisible: boolean;
  read: () => HistoryStartPaginationInput | null;
  load: () => Promise<boolean>;
  changed: (state: HistoryStartPaginationState) => void;
  scheduleSettle: () => void;
}) {
  let state: HistoryStartPaginationState = { status: "dormant", visible: input.initiallyVisible };
  let requestedKey: string | null = null;
  let completed = false;
  let fill = false;
  let generation = 0;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let armedGeneration: number | null = null;

  const publish = (status: HistoryStartPaginationState["status"], visible = state.visible) => {
    if (status === state.status && visible === state.visible) return;
    state = { status, visible };
    input.changed(state);
  };
  const clearDeadline = () => {
    clearTimeout(timeout);
    timeout = undefined;
    armedGeneration = null;
  };
  const clear = () => {
    generation++;
    clearDeadline();
  };
  const finish = (status: HistoryStartPaginationState["status"]) => {
    clear();
    publish(status, true);
  };
  const fail = () => finish("failed");

  /**
   * Dormant means no page was ever requested, so a reveal that waits for one never comes: an
   * unmeasurable viewport, or a fill owned by a request that never lands, would hold the opaque
   * initial-fill cover up for the panel's lifetime. The deadline below is the only other exit.
   */
  const owesReveal = () =>
    isHistoryStartLoadingOperation(state) || (state.status === "dormant" && !state.visible);

  const watchProgress = (geometry: HistoryStartPaginationInput | null) => {
    if (!owesReveal() || (completed && !geometry?.isReady)) {
      clearDeadline();
      return;
    }
    // One deadline per operation: a request that starts during this call re-arms it below.
    if (armedGeneration === generation) return;
    clearDeadline();
    const request = generation;
    armedGeneration = request;
    timeout = setTimeout(() => {
      timeout = undefined;
      armedGeneration = null;
      if (request !== generation) return;
      if (state.status === "dormant") {
        // No operation exists to fail, so the reveal is the whole timeout's job.
        publish("dormant", true);
        return;
      }
      // A completed request waits for its retained view to become measurable again.
      // Unfinished requests still time out even while the view is inactive.
      if (!completed || input.read()?.isReady) fail();
    }, 15_000);
  };

  const advanceLoading = (geometry: HistoryStartPaginationInput) => {
    if (!completed) return;
    if (geometry.progressKey !== null && geometry.progressKey !== requestedKey) {
      publish("settling");
      input.scheduleSettle();
    } else if (!geometry.hasOlderHistory) {
      finish("dormant");
    }
  };

  /**
   * Decides whether this update requests a page. A dormant state owes the reader either the start
   * of a fill or a reveal, and doing neither is what leaves the opaque cover up forever, so every
   * dormant exit below is one or the other. A short history is only worth covering while a page
   * can still fill it: without a cursor there is nothing to wait for, and the fill is skipped.
   */
  const canStartFill = (geometry: HistoryStartPaginationInput): boolean => {
    const atStart = geometry.distanceFromHistoryStart <= HISTORY_START_THRESHOLD_PX;
    if (state.status !== "dormant") {
      if (!atStart || (!geometry.isUnderfilled && state.status !== "ready")) return false;
      if (!geometry.hasOlderHistory) {
        finish("dormant");
        return false;
      }
      return !geometry.isLoadingOlderHistory && geometry.progressKey !== null;
    }
    if (!geometry.isUnderfilled) {
      publish("dormant", true);
      return false;
    }
    if (!atStart || geometry.isLoadingOlderHistory) return false;
    if (!geometry.hasOlderHistory) {
      finish("dormant");
      return false;
    }
    if (geometry.progressKey === null) {
      publish("dormant", true);
      return false;
    }
    return true;
  };

  const startFill = (geometry: HistoryStartPaginationInput) => {
    fill = geometry.isUnderfilled;
    requestedKey = geometry.progressKey;
    completed = false;
    publish("loading");
    const request = ++generation;
    watchProgress(geometry);
    void input.load().then(
      (applied) => {
        if (request !== generation) return undefined;
        if (!applied) {
          fail();
          return undefined;
        }
        completed = true;
        update();
        return undefined;
      },
      () => {
        if (request === generation) fail();
      },
    );
  };

  const update = () => {
    const geometry = input.read();
    watchProgress(geometry);
    if (!geometry) return;
    if (state.status === "loading") {
      advanceLoading(geometry);
      return;
    }
    if (state.status === "settling" || state.status === "failed" || !geometry.isReady) return;
    if (canStartFill(geometry)) startFill(geometry);
  };
  return {
    get state() {
      return state;
    },
    update,
    settle() {
      if (state.status !== "settling") return;
      const geometry = input.read();
      if (!geometry?.isReady) return;
      clear();
      if (fill && !geometry.isUnderfilled) {
        publish("dormant", true);
      } else if (geometry.distanceFromHistoryStart > HISTORY_START_THRESHOLD_PX) {
        publish("ready", true);
      } else if (!geometry.hasOlderHistory) {
        publish("dormant", true);
      } else {
        publish("ready");
        update();
      }
    },
    rearm() {
      if (state.status === "dormant" || state.status === "failed") publish("ready", true);
      update();
    },
    reveal() {
      publish(state.status, true);
    },
    reset(visible: boolean) {
      clear();
      publish("dormant", visible);
    },
    dispose: clear,
  };
}
