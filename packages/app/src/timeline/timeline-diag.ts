// DIAG(timeline-wedge): temporary instrumentation for the stuck-timeline report, remove after 2026-12-31.
// Every line goes through `console.warn`: the desktop main process only forwards renderer console
// output through electron-log's renderer-console spy, and warn/error is what actually reaches
// ~/Library/Logs/Paseo/main.log (a renderer `console.warn` from Animated already lands there).
const DIAG_PREFIX = "[timeline-diag]";
export const TIMELINE_DIAG_HEARTBEAT_MS = 5_000;

// Keep test output readable; the packaged renderer never runs with NODE_ENV=test.
const diagDisabled = typeof process !== "undefined" && process.env?.NODE_ENV === "test";

const lastSignatureByKey = new Map<string, string>();

function stringifyDiagField(field: unknown): unknown {
  if (field instanceof Error) {
    return { name: field.name, message: field.message };
  }
  return field;
}

function safeStringifyFields(fields: Record<string, unknown>): string {
  try {
    return JSON.stringify(fields, (_key, value) => stringifyDiagField(value));
  } catch {
    // DIAG(timeline-wedge): a diagnostic line must never throw into the timeline path.
    return '{"serializeFailed":true}';
  }
}

export function timelineDiagErrorMessage(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

/** Rough payload size, enough to tell a 142 KB page from an empty one. */
export function timelineDiagPayloadBytes(value: unknown): number {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    // DIAG(timeline-wedge): unmeasurable payload is reported as -1, never thrown.
    return -1;
  }
}

export function timelineDiag(event: string, fields: Record<string, unknown> = {}): void {
  if (diagDisabled) return;
  console.warn(`${DIAG_PREFIX} ${event} ${safeStringifyFields(fields)}`);
}

// DIAG(timeline-wedge): remove after 2026-12-31. One line per renderer boot, so a log that holds
// no other `[timeline-diag]` line says the forwarding broke rather than the timeline never ran.
timelineDiag("renderer-boot", {});

/** Logs only when `signature` changes for `key`, so per-render reads do not flood the log. */
export function timelineDiagChange(
  key: string,
  signature: string,
  event: string,
  fields: Record<string, unknown>,
): void {
  if (diagDisabled) return;
  if (lastSignatureByKey.get(key) === signature) return;
  lastSignatureByKey.set(key, signature);
  timelineDiag(event, fields);
}

/**
 * Repeats the state of a wedged surface while it is wedged, so the stuck predicate names itself
 * instead of waiting for an event that never arrives.
 */
export function startTimelineDiagHeartbeat(input: {
  agentId: string;
  read: () => Record<string, unknown>;
  intervalMs?: number;
}): () => void {
  if (diagDisabled) return () => {};
  const startedAt = Date.now();
  const emit = () => {
    timelineDiag("heartbeat", {
      agentId: input.agentId,
      wedgedMs: Date.now() - startedAt,
      ...input.read(),
    });
  };
  emit();
  const timer = setInterval(emit, input.intervalMs ?? TIMELINE_DIAG_HEARTBEAT_MS);
  return () => clearInterval(timer);
}
