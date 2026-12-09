import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";

import { ApnsClient } from "./apns-client.js";
import { loadKeys, saveKeys } from "./keys.js";
import { liveActivityDir } from "./paths.js";

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "paseo-live-activity-keys-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function ecPem(): string {
  return generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
}

test("the plugin's directory name under PASEO_HOME is preserved", () => {
  expect(liveActivityDir({ PASEO_HOME: "/tmp/paseo-home" })).toBe("/tmp/paseo-home/live-activity");
});

test("a v1 single-key apns file upgrades: it counts for both environments, then saves as version 2", async () => {
  const dir = await tempDir();
  const p8 = ecPem();
  // The legacy file has no version field at all: one key, used for both environments.
  await writeFile(
    join(dir, "apns-key.json"),
    JSON.stringify({ teamId: "TEAM123456", keyId: "DEVKEY1234", p8 }),
  );

  const legacy = await loadKeys(dir);
  expect(legacy.development?.keyId).toBe("DEVKEY1234");
  expect(legacy.production?.keyId).toBe("DEVKEY1234");
  expect(legacy.development?.p8).toBe(p8);

  saveKeys({ development: { teamId: "TEAM123456", keyId: "DEVKEY1234", p8 } }, dir);

  const written = JSON.parse(await readFile(join(dir, "apns-key.json"), "utf8"));
  expect(written.version).toBe(2);
  expect(written.keys.development.keyId).toBe("DEVKEY1234");
  expect(written.keys.production).toBeUndefined();
  expect((await stat(join(dir, "apns-key.json"))).mode & 0o777).toBe(0o600);

  const upgraded = await loadKeys(dir);
  expect(upgraded.development?.keyId).toBe("DEVKEY1234");
  expect(upgraded.production).toBeUndefined();

  const client = new ApnsClient();
  client.setKeys(upgraded);
  expect(client.configuredFor("development")).toBe(true);
  expect(client.configuredFor("production")).toBe(false);
  client.close();
});

test("a version 2 file keeps each environment's own key", async () => {
  const dir = await tempDir();
  const p8 = ecPem();
  saveKeys(
    {
      development: { teamId: "TEAM123456", keyId: "DEVKEY1234", p8 },
      production: { teamId: "TEAM123456", keyId: "PRODKEY987", p8 },
    },
    dir,
  );
  const keys = await loadKeys(dir);
  expect(keys.development?.keyId).toBe("DEVKEY1234");
  expect(keys.production?.keyId).toBe("PRODKEY987");
});

test("a missing, malformed or partial key file reads as no key instead of throwing", async () => {
  const dir = await tempDir();
  expect(await loadKeys(dir)).toEqual({});
  await writeFile(join(dir, "apns-key.json"), JSON.stringify({ version: 2, keys: {} }));
  expect(await loadKeys(dir)).toEqual({});
  await writeFile(
    join(dir, "apns-key.json"),
    JSON.stringify({ version: 2, keys: { production: { teamId: "T" } } }),
  );
  expect(await loadKeys(dir)).toEqual({});
});
