/**
 * §5.5 of upstream-sync-0.20-plan.md: the pre-sync (v0.18.2) client against the post-sync daemon.
 *
 * The old client's `DaemonClient` validates every inbound frame against the 0.18.2 schemas, so a
 * frame the daemon sends in a shape the older schemas reject surfaces as a
 * "Message validation failed" warn on the injected logger (and a rejected waiter when the frame
 * answers a request). That warn is the gate; the two log-capture probes prove the arrays feeding
 * the gate are wired.
 *
 * The artifact is not in this repo. Build it from the pre-sync head, then run this file:
 *
 *   git worktree add /tmp/w18-client e5d8b4b1e
 *   cd /tmp/w18-client && npm ci && npm run build --workspace=@getpaseo/client
 *   npx vitest run packages/server/src/server/daemon-e2e/old-client-compat.test.ts --bail=1
 *
 * `PASEO_OLD_CLIENT` overrides the artifact path. The import is computed on purpose: a static
 * import of a path outside the repo fails `npm run typecheck` before this file can run.
 */
import { existsSync } from "node:fs";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pino from "pino";
import { WebSocket } from "ws";
import { describe, expect, test } from "vitest";
import { createTestPaseoDaemon } from "../test-utils/paseo-daemon.js";

const OLD_CLIENT_ARTIFACT =
  process.env.PASEO_OLD_CLIENT ?? "/tmp/w18-client/packages/client/dist/daemon-client.js";

const CLIENT_VALIDATION_FAILURE = "Message validation failed";
const CLIENT_SKIPPED_ELEMENTS = "Skipped message elements this client does not recognize";

/** Records the probes produce, so they stay readable without failing the gate they prove. */
const PROBE_MESSAGES = new Set(["log-capture probe", "Failed to download file"]);

type ClientLogLevel = "debug" | "info" | "warn" | "error";
interface ClientLogEntry {
  level: ClientLogLevel;
  msg: string | undefined;
}

interface PinoRecord {
  level: number;
  msg?: string;
  [key: string]: unknown;
}

interface OldClientLogger {
  debug(obj: object, msg?: string): void;
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

interface OldWebSocketLike {
  readyState: number;
  send(data: string | Uint8Array | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

interface OldDaemonClientConfig {
  url: string;
  clientId: string;
  webSocketFactory: (
    url: string,
    options?: { headers?: Record<string, string>; protocols?: string[] },
  ) => OldWebSocketLike;
  logger: OldClientLogger;
}

interface OldDaemonClient {
  connect(): Promise<void>;
  close(): Promise<void>;
  fetchAgents(options: { subscribe: Record<string, never> }): Promise<{ entries: unknown[] }>;
  createWorkspace(options: {
    source: { kind: "directory"; path: string };
    idempotencyKey?: string;
  }): Promise<{ workspace: { id: string } | null; error: string | null }>;
  createTerminal(
    cwd: string,
    name?: string,
  ): Promise<{ terminal: { id: string } | null; error: string | null }>;
  subscribeTerminal(terminalId: string): Promise<{ subscriptionId?: string; error: string | null }>;
  requestDownloadToken(
    cwd: string,
    path: string,
  ): Promise<{ token: string | null; error: string | null }>;
}

interface OldDaemonClientModule {
  DaemonClient: new (config: OldDaemonClientConfig) => OldDaemonClient;
}

async function loadOldClient(): Promise<OldDaemonClientModule> {
  const artifactUrl = pathToFileURL(OLD_CLIENT_ARTIFACT).href;
  return (await import(artifactUrl)) as OldDaemonClientModule;
}

/** A refused handshake never resolves this client generation's `connect()`. */
async function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not settle within ${ms}ms`)), ms);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const artifactPresent = existsSync(OLD_CLIENT_ARTIFACT);
if (!artifactPresent) {
  console.warn(
    `[old-client-compat] skipped: no pre-sync client artifact at ${OLD_CLIENT_ARTIFACT}. ` +
      "Build it per §5.5 (git worktree add /tmp/w18-client e5d8b4b1e; npm ci; " +
      "npm run build --workspace=@getpaseo/client) or set PASEO_OLD_CLIENT.",
  );
}

describe.skipIf(!artifactPresent)("old client against the current daemon", () => {
  test("a v0.18.2 client reaches the sessions list and opens a terminal without a validation failure", async () => {
    const records: PinoRecord[] = [];
    const logger = pino(
      { level: "debug" },
      {
        write: (line: string) => {
          records.push(JSON.parse(line) as PinoRecord);
        },
      },
    );

    const daemon = await createTestPaseoDaemon({ logger });
    const cwd = await mkdtemp(path.join(tmpdir(), "old-client-compat-"));
    let client: OldDaemonClient | null = null;

    try {
      // (a) The stream reaches pino. Without this the empty `unexpected()` reading after the
      // connect window is also what a logger nobody connected prints.
      logger.error({ probe: "log-capture" }, "log-capture probe");
      await new Promise((resolve) => setImmediate(resolve));
      expect(
        records.filter((record) => record.level >= 50 && record.msg === "log-capture probe"),
      ).toHaveLength(1);

      const clientLog: ClientLogEntry[] = [];
      const capture =
        (level: ClientLogLevel) =>
        (_obj: object, msg?: string): void => {
          clientLog.push({ level, msg });
        };

      const baseline = records.length;

      const { DaemonClient } = await loadOldClient();
      client = new DaemonClient({
        url: `ws://127.0.0.1:${daemon.port}/ws`,
        clientId: "clid_old_client_1",
        webSocketFactory: (url, options) =>
          new WebSocket(url, options?.protocols) as unknown as OldWebSocketLike,
        logger: {
          debug: capture("debug"),
          info: capture("info"),
          warn: capture("warn"),
          error: capture("error"),
        },
      });

      await withDeadline(client.connect(), 30_000, "connect()");

      // (c) The client writes into the injected logger, so the validation-failure filter below
      // is reading a logger the client actually holds.
      expect(clientLog.filter((entry) => entry.msg === "DaemonClientTransition")).not.toHaveLength(
        0,
      );

      // (b) The daemon writes through the logger it was handed: a download token issued for a
      // file that is then deleted makes the route's `open()` fail and log at error.
      const probeFileName = "download-probe.txt";
      await writeFile(path.join(cwd, probeFileName), "old-client-compat probe");
      const downloadToken = await client.requestDownloadToken(cwd, probeFileName);
      expect(downloadToken.error).toBeNull();
      if (downloadToken.token === null) throw new Error("download token probe issued no token");
      await unlink(path.join(cwd, probeFileName));
      const download = await fetch(
        `http://127.0.0.1:${daemon.port}/api/files/download?token=${encodeURIComponent(downloadToken.token)}`,
      );
      expect(download.status).toBe(404);
      expect(
        records.filter((record) => record.level >= 50 && record.msg === "Failed to download file"),
      ).toHaveLength(1);

      const agents = await client.fetchAgents({ subscribe: {} });
      expect(Array.isArray(agents.entries)).toBe(true);

      // The legacy terminal path resolves `cwd` against the workspace roots the daemon knows. A
      // real 0.18.2 client's daemon knows its workspace, so register one through the old client
      // first; otherwise the probe measures an unregistered directory, not the wire contract.
      const registered = await withDeadline(
        client.createWorkspace({
          source: { kind: "directory", path: cwd },
          idempotencyKey: "old-client-compat-workspace",
        }),
        60_000,
        "createWorkspace()",
      );
      expect(registered.error).toBeNull();
      const workspaceId = registered.workspace?.id;
      if (!workspaceId) throw new Error("workspace registration returned no workspace");

      const created = await client.createTerminal(cwd, "old-client-compat");
      expect(created.error).toBeNull();
      const terminalId = created.terminal?.id;
      if (!terminalId) throw new Error("terminal probe created no terminal");
      const subscribed = await client.subscribeTerminal(terminalId);
      expect(subscribed.error).toBeNull();
      console.info(`[old-client-compat] legacy cwd-only terminal probe created ${terminalId}`);

      const unexpected = records
        .slice(baseline)
        .filter((record) => record.level >= 50 && !PROBE_MESSAGES.has(String(record.msg)));
      expect(unexpected).toEqual([]);

      const validationFailures = clientLog.filter(
        (entry) => entry.msg === CLIENT_VALIDATION_FAILURE,
      );
      expect(validationFailures).toEqual([]);

      // Skipped list elements are the expected outcome of an older schema meeting newer fields,
      // so they are pass evidence rather than a gate.
      const skippedElements = clientLog.filter((entry) => entry.msg === CLIENT_SKIPPED_ELEMENTS);
      const daemonErrorProbes = records.filter(
        (record) => record.level >= 50 && record.msg === "Failed to download file",
      ).length;
      const clientTransitions = clientLog.filter(
        (entry) => entry.msg === "DaemonClientTransition",
      ).length;
      console.info(
        `[old-client-compat] probes fired: ${daemonErrorProbes} daemon error record(s), ` +
          `${clientTransitions} client transition(s)`,
      );
      console.info(
        `[old-client-compat] ${skippedElements.length} skipped-element notice(s): ` +
          skippedElements.map((entry) => entry.level).join(", "),
      );
    } finally {
      await client?.close().catch(() => undefined);
      await daemon.close();
      await rm(cwd, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, 120_000);
});
