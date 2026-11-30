import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnProcess } from "../../../utils/spawn.js";
import { afterEach, describe, expect, test, vi } from "vitest";

import { CodexAppServerAgentClient } from "./codex-app-server-agent.js";
import { runProviderRefreshWithDeadline } from "../provider-refresh-deadline.js";
import { createTestLogger } from "../../../test-utils/test-logger.js";
import { asInternals } from "../../test-utils/class-mocks.js";
import { createCodexAppServerChildProcess } from "./codex/test-utils/fake-app-server.js";

describe("CodexAppServerAgentClient spawn error handling", () => {
  const logger = createTestLogger();

  test("fetchCatalog rejects gracefully when the codex binary does not exist", async () => {
    const client = new CodexAppServerAgentClient(logger, {
      command: {
        mode: "replace",
        argv: ["/nonexistent/codex-binary-that-does-not-exist"],
      },
    });

    const uncaughtErrors: unknown[] = [];
    const onUncaught = (err: unknown) => {
      uncaughtErrors.push(err);
    };
    process.on("uncaughtException", onUncaught);

    try {
      await expect(
        client.fetchCatalog({ scope: "workspace", cwd: "/tmp/codex-models", force: false }),
      ).rejects.toThrow();
      // Drain microtask queue to ensure no deferred uncaught errors
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(uncaughtErrors).toHaveLength(0);
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });

  test("fetchCatalog settles when the refresh deadline aborts an unanswered initialize", async () => {
    const child = createCodexAppServerChildProcess();
    const kill = vi.spyOn(child, "kill");
    const client = new CodexAppServerAgentClient(logger, undefined, {
      appServerProcess: {
        resolvePrefix: async () => ({ command: "codex", args: [] }),
        spawn: () => child,
      },
    });

    await expect(
      runProviderRefreshWithDeadline({
        label: "Codex",
        timeoutMs: 50,
        operation: (context) =>
          client.fetchCatalog(
            { scope: "workspace", cwd: "/tmp/codex-models", force: false },
            context,
          ),
      }),
    ).rejects.toThrow("Timed out refreshing Codex after 50ms");
    expect(kill).toHaveBeenCalled();
  });

  test("listImportableSessions rejects gracefully when the codex binary does not exist", async () => {
    const client = new CodexAppServerAgentClient(logger, {
      command: {
        mode: "replace",
        argv: ["/nonexistent/codex-binary-that-does-not-exist"],
      },
    });

    const uncaughtErrors: unknown[] = [];
    const onUncaught = (err: unknown) => {
      uncaughtErrors.push(err);
    };
    process.on("uncaughtException", onUncaught);

    try {
      await expect(client.listImportableSessions()).rejects.toThrow();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(uncaughtErrors).toHaveLength(0);
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });
  test("a missing launch wrap fails the open and never starts the bare codex command", async () => {
    const spawned: Array<{ command: string; args: string[]; wrap?: readonly string[] }> = [];
    const client = new CodexAppServerAgentClient(logger, undefined, {
      appServerProcess: {
        resolvePrefix: async () => ({ command: process.execPath, args: ["codex.js"] }),
        spawn: ({ command, args, options }) => {
          spawned.push({ command, args, wrap: options.wrap });
          return spawnProcess(command, args, options);
        },
      },
    });
    // Skip the host-side version probes; they are not session spawns.
    Object.assign(client, {
      goalsEnabledPromise: Promise.resolve(false),
      autoReviewEnabledPromise: Promise.resolve(false),
    });

    await expect(
      client.createSession(
        { provider: "codex", cwd: "/tmp/codex-wrap" },
        { wrap: ["/nonexistent/launch-wrap-that-does-not-exist", "--flag"] },
      ),
    ).rejects.toThrow(/ENOENT/u);
    expect(spawned).toEqual([
      {
        command: process.execPath,
        args: ["codex.js", "app-server"],
        wrap: ["/nonexistent/launch-wrap-that-does-not-exist", "--flag"],
      },
    ]);
  });
});

describe("CodexAppServerAgentClient app-server arguments under the daemon sandbox", () => {
  const dirs: string[] = [];
  afterEach(() => {
    vi.unstubAllEnvs();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function appServerArgs(): Promise<string[]> {
    const dir = mkdtempSync(join(tmpdir(), "codex-args-"));
    dirs.push(dir);
    const shim = join(dir, "codex");
    const out = join(dir, "args");
    writeFileSync(shim, `#!/bin/sh\nprintf '%s\\n' "$@" > ${JSON.stringify(out)}\n`);
    chmodSync(shim, 0o755);
    const client = new CodexAppServerAgentClient(createTestLogger(), {
      command: { mode: "replace", argv: [shim] },
    });
    const spawn = await asInternals<{
      prepareAppServerSpawn: (options: {
        environment: Record<string, string>;
      }) => Promise<() => import("node:child_process").ChildProcess>;
    }>(client).prepareAppServerSpawn({ environment: { PATH: process.env.PATH ?? "" } });
    const child = spawn();
    await new Promise((resolve) => child.once("exit", resolve));
    return readFileSync(out, "utf8").trim().split("\n");
  }

  test("forces sandbox_mode on the command line", async () => {
    vi.stubEnv("PASEO_SANDBOX", "seatbelt");
    expect(await appServerArgs()).toEqual([
      "app-server",
      "-c",
      'sandbox_mode="danger-full-access"',
    ]);
  });

  test("leaves the arguments alone when the daemon is not sandboxed", async () => {
    vi.stubEnv("PASEO_SANDBOX", "");
    expect(await appServerArgs()).toEqual(["app-server"]);
  });
});
