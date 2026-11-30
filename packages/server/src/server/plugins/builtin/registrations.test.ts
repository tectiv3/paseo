import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import { expect, test } from "vitest";
import { PluginRuntime } from "../runtime.js";
import { builtinPlugins, resolveBuiltinPluginsRoot } from "./index.js";

const repoRoot = path.resolve(import.meta.dirname, "../../../../../..");

/** The version the daemon reports; every bundled manifest must accept it. */
async function daemonVersion(): Promise<string> {
  const manifest = JSON.parse(
    await readFile(path.join(repoRoot, "packages/server/package.json"), "utf8"),
  ) as { version: string };
  return manifest.version;
}

test("bundled provider and usage-source plugins register through the loader", async () => {
  const settingsDirectory = await mkdtemp(path.join(os.tmpdir(), "paseo-builtin-registrations-"));
  const runtime = new PluginRuntime(pino({ level: "silent" }), await daemonVersion(), {
    settingsDirectory,
  });
  // A built-in plugin counts as running without an attached client; it still expects a
  // `server_info` reply to its `hello` before it registers anything.
  const version = await daemonVersion();
  runtime.bindPaseoSessionHost({
    async attachPluginSocket(_pluginId, socket) {
      const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
      socket.on("message", (data) => {
        if (typeof data !== "string") return;
        if ((JSON.parse(data) as { type?: string }).type !== "hello") return;
        socket.send(
          JSON.stringify({
            type: "session",
            message: {
              type: "status",
              payload: {
                status: "server_info",
                serverId: "builtin-test",
                hostname: "builtin-test",
                version,
                features: {},
              },
            },
          }),
        );
      });
      return { closed };
    },
  });
  const root = resolveBuiltinPluginsRoot();
  try {
    for (const id of [
      "hoplite-provider",
      "muse-provider",
      "goose-provider",
      "hermes-provider",
      "antigravity-provider",
      "claude-usage-source",
      "codex-usage-source",
      "openrouter-host-usage-source",
    ] as const) {
      expect(builtinPlugins).toContain(id);
      await runtime.startBuiltinPlugin({ id, directory: path.join(root, id) });
    }

    expect(runtime.getProviderRegistrations("hoplite-provider")).toEqual([
      expect.objectContaining({
        id: "hoplite",
        installation: expect.objectContaining({
          installUrl: "https://hoplite.sh/docs/cli#install",
          updateUrl: "https://hoplite.sh/docs/cli#upgrade",
          hasInspect: true,
          hasCheckForUpdates: true,
        }),
      }),
    ]);
    expect(runtime.getProviderRegistrations("muse-provider")).toEqual([
      expect.objectContaining({
        id: "muse",
        installation: expect.objectContaining({
          installUrl: "https://paseo.sh/docs/muse-code",
          hasInspect: true,
          hasCheckForUpdates: true,
        }),
      }),
    ]);
    expect(runtime.getProviderRegistrations("goose-provider")).toEqual([
      expect.objectContaining({ id: "goose", requiresConfiguration: true }),
    ]);
    expect(runtime.getProviderRegistrations("hermes-provider")).toEqual([
      expect.objectContaining({ id: "hermes", requiresConfiguration: true }),
    ]);
    // Its own id, so a marketplace plugin registering "openrouter" cannot take its place.
    expect(runtime.getUsageSourceRegistrations("openrouter-host-usage-source")).toEqual([
      expect.objectContaining({ id: "openrouter-host", label: "OpenRouter" }),
    ]);
    // Each usage source registers under its own id; two plugins sharing one id would collide.
    expect(
      ["antigravity-provider", "claude-usage-source", "codex-usage-source"].map((plugin) =>
        runtime.getUsageSourceRegistrations(plugin).map((source) => source.id),
      ),
    ).toEqual([["antigravity"], ["claude"], ["codex"]]);
  } finally {
    await runtime.stopAll();
    await rm(settingsDirectory, { recursive: true, force: true });
  }
}, 60_000);
