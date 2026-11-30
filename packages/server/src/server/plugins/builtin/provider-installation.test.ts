import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import { DaemonClient } from "../../test-utils/daemon-client.js";
import { createTestPaseoDaemon } from "../../test-utils/paseo-daemon.js";
import { BuiltinPluginLoader } from "./index.js";

// The fixture answers `--version` for whichever provider launch points at it.
const fixture = path.resolve(import.meta.dirname, "installation-fixture.mjs");

test("bundled provider plugins answer provider.installation.inspect", async () => {
  const paseoHome = await mkdtemp(path.join(os.tmpdir(), "paseo-builtin-installation-"));
  const daemon = await createTestPaseoDaemon({
    paseoHomeRoot: paseoHome,
    cleanup: false,
    mcpEnabled: false,
    pluginsEnabled: true,
    builtinPlugins: new BuiltinPluginLoader(undefined, ["hoplite-provider", "muse-provider"]),
  });
  const client = new DaemonClient({ url: `ws://127.0.0.1:${daemon.port}/ws` });
  try {
    await client.connect();
    await client.fetchAgents({ subscribe: {} });
    await client.patchDaemonConfig({
      providers: {
        hoplite: {
          enabled: true,
          command: [process.execPath, fixture],
          env: { PASEO_FIXTURE_VERSION: "3.4.0" },
        },
        muse: {
          enabled: true,
          command: [process.execPath, fixture],
          env: { PASEO_FIXTURE_VERSION: "Muse Code 1.4.18 (1.4.18-R8600.1)" },
        },
      },
    });
    await expect
      .poll(
        async () =>
          (await client.getProvidersSnapshot()).entries
            .filter((entry) => entry.provider === "hoplite" || entry.provider === "muse")
            .map((entry) => entry.provider)
            .sort(),
        { timeout: 30_000 },
      )
      .toEqual(["hoplite", "muse"]);

    const hoplite = await client.inspectProviderInstallation("hoplite");
    expect(hoplite.error).toBeNull();
    expect(hoplite.installation).toEqual({
      installUrl: "https://hoplite.sh/docs/cli#install",
      updateUrl: "https://hoplite.sh/docs/cli#upgrade",
      inspection: { status: "installed", version: "3.4.0" },
    });

    const muse = await client.inspectProviderInstallation("muse");
    expect(muse.error).toBeNull();
    expect(muse.installation).toEqual({
      installUrl: "https://paseo.sh/docs/muse-code",
      inspection: { status: "installed", version: "1.4.18-R8600.1" },
    });
  } finally {
    await client.close();
    await daemon.close();
    await rm(paseoHome, { recursive: true, force: true });
  }
}, 120_000);
