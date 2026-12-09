import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";

import { DeviceStore } from "./device-store.js";
import { newDevice } from "./decide.js";

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "paseo-live-activity-devices-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// Exactly what the plugin's Store.saveDevices writes (schema version 1), including one record from
// before alertToken / activityStartedAt / lastStartAt / lastSentWaiting existed.
const PLUGIN_DEVICES_JSON = `{
  "version": 1,
  "devices": [
    {
      "deviceId": "phone-a",
      "bundleId": "com.example.paseo",
      "environment": "development",
      "pushToStartToken": "aaaa",
      "activityToken": "bbbb",
      "alertToken": "cccc",
      "hosts": [{ "serverId": "host-a", "label": "Studio" }],
      "activityStartedAt": 1762345678901,
      "lastStartAt": 1762345678000,
      "lastSent": {
        "state": { "updatedAt": 1762345678, "running": 1, "waiting": 0, "failed": 0, "rows": [], "offline": [] },
        "at": 1762345678000
      },
      "lastSentWaiting": 0
    },
    {
      "deviceId": "phone-b",
      "bundleId": "com.example.paseo",
      "environment": "production",
      "pushToStartToken": null,
      "activityToken": null,
      "alertToken": "dddd",
      "hosts": [
        { "serverId": "host-a", "label": "Studio" },
        { "serverId": "host-b", "label": "mini" }
      ],
      "activityStartedAt": null,
      "lastStartAt": null,
      "lastSent": null,
      "lastSentWaiting": 2
    },
    {
      "deviceId": "legacy-phone",
      "bundleId": "com.example.paseo",
      "environment": "staging",
      "hosts": []
    }
  ]
}
`;

test("a devices.json written by the plugin loads with the same device count and null defaults", async () => {
  const dir = await tempDir();
  await writeFile(join(dir, "devices.json"), PLUGIN_DEVICES_JSON);
  const store = new DeviceStore(dir);
  const devices = await store.loadDevices();
  expect(devices.length).toBe(3);
  expect(devices.map((d) => d.deviceId)).toEqual(["phone-a", "phone-b", "legacy-phone"]);
  expect(devices[0].alertToken).toBe("cccc");
  expect(devices[0].activityStartedAt).toBe(1762345678901);
  expect(devices[1].lastSentWaiting).toBe(2);
  expect(devices[1].hosts.map((h) => h.serverId)).toEqual(["host-a", "host-b"]);
  // A record from before the notification fields existed reads as null / defaults, unknown env as production
  expect(devices[2].alertToken).toBeNull();
  expect(devices[2].activityStartedAt).toBeNull();
  expect(devices[2].lastStartAt).toBeNull();
  expect(devices[2].lastSent).toBeNull();
  expect(devices[2].lastSentWaiting).toBe(0);
  expect(devices[2].environment).toBe("production");
  expect(devices[2].hosts).toEqual([]);
  expect(store.getDevice("phone-b")?.alertToken).toBe("dddd");
  expect(store.listDevices().length).toBe(3);
});

test("flushDevices writes schema version 1 as a private file", async () => {
  const dir = await tempDir();
  const store = new DeviceStore(dir);
  await store.loadDevices();
  const device = newDevice({
    deviceId: "phone-a",
    bundleId: "com.example.paseo",
    environment: "development",
  });
  device.alertToken = "ef".repeat(32);
  store.upsertDevice(device);
  store.flushDevices();

  const path = join(dir, "devices.json");
  const written = JSON.parse(await readFile(path, "utf8"));
  expect(written.version).toBe(1);
  expect(written.devices.length).toBe(1);
  expect(written.devices[0].alertToken).toBe("ef".repeat(32));
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect((await stat(dir)).mode & 0o777).toBe(0o700);

  const restored = await new DeviceStore(dir).loadDevices();
  expect(restored.map((d) => d.deviceId)).toEqual(["phone-a"]);
});

test("a write that was pending before a delete cannot resurrect the deleted device", async () => {
  const dir = await tempDir();
  const store = new DeviceStore(dir);
  await store.loadDevices();
  store.upsertDevice(
    newDevice({ deviceId: "phone-a", bundleId: "com.example.paseo", environment: "development" }),
  );
  store.flushDevices();

  // A register that read the registry earlier holds the old list, but the store serializes its own map.
  const staleSnapshot = store.listDevices();
  expect(store.deleteDevice("phone-a")).toBe(true);
  store.flushDevices();
  expect(staleSnapshot.length).toBe(1);

  const onDisk = await new DeviceStore(dir).loadDevices();
  expect(onDisk).toEqual([]);
});

test("a missing or unusable devices file reads as no devices, a corrupt one throws", async () => {
  const dir = await tempDir();
  expect(await new DeviceStore(dir).loadDevices()).toEqual([]);

  await writeFile(join(dir, "devices.json"), JSON.stringify({ version: 1 }));
  expect(await new DeviceStore(dir).loadDevices()).toEqual([]);

  await writeFile(
    join(dir, "devices.json"),
    JSON.stringify({ version: 1, devices: [{ bundleId: "no-id" }] }),
  );
  expect(await new DeviceStore(dir).loadDevices()).toEqual([]);

  await writeFile(join(dir, "devices.json"), "{not json");
  await expect(new DeviceStore(dir).loadDevices()).rejects.toThrow();
});
