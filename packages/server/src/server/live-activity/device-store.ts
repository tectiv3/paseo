import { readFile } from "node:fs/promises";
import path from "node:path";

import { ensurePrivateFile, writePrivateFileAtomicSync } from "../private-files.js";
import type { Device } from "./decide.js";
import { liveActivityDir } from "./paths.js";

const DEVICES_FILE = "devices.json";

/**
 * The device registry in devices.json (schema version 1) under the live-activity directory.
 *
 * Writes are synchronous and always serialize the store's current map, so a register whose write was
 * queued before an unregister cannot land afterwards and resurrect the deleted device.
 */
export class DeviceStore {
  readonly dir: string;
  private devices = new Map<string, Device>();

  constructor(dir: string = liveActivityDir()) {
    this.dir = dir;
  }

  /** Read devices.json; a missing file or one without a devices array means no devices. */
  async loadDevices(): Promise<Device[]> {
    const raw = await this.readJson();
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.devices)) {
      this.devices = new Map();
      return [];
    }
    const devices = (raw.devices as Partial<Device>[])
      .filter((d) => d && typeof d.deviceId === "string")
      .map(
        (d): Device => ({
          deviceId: d.deviceId as string,
          bundleId: d.bundleId ?? "",
          environment: d.environment === "development" ? "development" : "production",
          pushToStartToken: d.pushToStartToken ?? null,
          activityToken: d.activityToken ?? null,
          // Records written before this field existed read as null.
          alertToken: d.alertToken ?? null,
          hosts: Array.isArray(d.hosts) ? d.hosts : [],
          activityStartedAt: d.activityStartedAt ?? null,
          lastStartAt: d.lastStartAt ?? null,
          lastSent: d.lastSent ?? null,
          lastSentWaiting: d.lastSentWaiting ?? 0,
        }),
      );
    this.devices = new Map(devices.map((device) => [device.deviceId, device]));
    return devices;
  }

  listDevices(): Device[] {
    return [...this.devices.values()];
  }

  getDevice(deviceId: string): Device | undefined {
    return this.devices.get(deviceId);
  }

  /** Keeps the object identity: callers mutate the record in place, including while a push is in flight. */
  upsertDevice(device: Device): void {
    this.devices.set(device.deviceId, device);
  }

  deleteDevice(deviceId: string): boolean {
    return this.devices.delete(deviceId);
  }

  /** Atomically write the current map as schema version 1. */
  flushDevices(): void {
    const payload = { version: 1, devices: this.listDevices() };
    writePrivateFileAtomicSync(this.filePath(), JSON.stringify(payload, null, 2) + "\n");
  }

  private filePath(): string {
    return path.join(this.dir, DEVICES_FILE);
  }

  private async readJson(): Promise<{ devices?: unknown } | null> {
    const filePath = this.filePath();
    try {
      const raw = await readFile(filePath, "utf8");
      ensurePrivateFile(filePath);
      return JSON.parse(raw);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }
}
