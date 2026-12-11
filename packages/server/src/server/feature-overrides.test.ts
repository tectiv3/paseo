import { afterEach, describe, expect, test } from "vitest";
import { createTestPaseoDaemon, DaemonClient, type TestPaseoDaemon } from "./test-utils/index.js";
import {
  FEATURES_OFF_ENV_VAR,
  omitDisabledFeatures,
  resolveFeaturesOff,
} from "./feature-overrides.js";

const ADVERTISED = ["providerSubagents", "providerSubagentNesting", "agentDetach"];

describe("resolveFeaturesOff", () => {
  test("treats unset, empty and whitespace-only values as no override", () => {
    expect(resolveFeaturesOff(undefined, ADVERTISED).size).toBe(0);
    expect(resolveFeaturesOff("", ADVERTISED).size).toBe(0);
    expect(resolveFeaturesOff("  ,  ", ADVERTISED).size).toBe(0);
  });

  test("parses trimmed, comma-separated names", () => {
    expect([...resolveFeaturesOff(" providerSubagentNesting , agentDetach ", ADVERTISED)]).toEqual([
      "providerSubagentNesting",
      "agentDetach",
    ]);
  });

  test("rejects names this daemon does not advertise", () => {
    expect(() => resolveFeaturesOff("providerSubagentNestingg", ADVERTISED)).toThrow(
      /providerSubagentNestingg/,
    );
  });
});

describe("omitDisabledFeatures", () => {
  test("drops only the named keys", () => {
    const features = { providerSubagents: true, agentDetach: true };
    const disabled = resolveFeaturesOff("agentDetach", Object.keys(features));
    expect(omitDisabledFeatures({ ...features }, disabled)).toEqual({ providerSubagents: true });
  });
});

describe("PASEO_FEATURES_OFF advertised over a socket", () => {
  const daemons: TestPaseoDaemon[] = [];
  const clients: DaemonClient[] = [];
  const previousEnvValue = process.env[FEATURES_OFF_ENV_VAR];

  afterEach(async () => {
    if (previousEnvValue === undefined) {
      delete process.env[FEATURES_OFF_ENV_VAR];
    } else {
      process.env[FEATURES_OFF_ENV_VAR] = previousEnvValue;
    }
    while (clients.length > 0) {
      await clients
        .pop()!
        .close()
        .catch(() => undefined);
    }
    while (daemons.length > 0) {
      await daemons.pop()!.close();
    }
  });

  async function startDaemonWithFeaturesOff(value: string | undefined): Promise<TestPaseoDaemon> {
    if (value === undefined) {
      delete process.env[FEATURES_OFF_ENV_VAR];
    } else {
      process.env[FEATURES_OFF_ENV_VAR] = value;
    }
    const daemon = await createTestPaseoDaemon({ mcpEnabled: false, relayEnabled: false });
    daemons.push(daemon);
    return daemon;
  }

  async function readAdvertisedFeatures(daemon: TestPaseoDaemon) {
    const client = new DaemonClient({
      url: `ws://127.0.0.1:${daemon.port}/ws`,
      clientId: "features-off-test",
      reconnect: { enabled: false },
    });
    clients.push(client);
    await client.connect();
    const events = client.observeEvents(["status.server_info"]);
    await events.ready;
    return client.getLastServerInfoMessage()?.features;
  }

  test("advertises the subagent features when the env var is unset", async () => {
    const daemon = await startDaemonWithFeaturesOff(undefined);

    const features = await readAdvertisedFeatures(daemon);

    expect(features?.providerSubagentNesting).toBe(true);
    expect(features?.agentDetach).toBe(true);
  });

  test("omits the named features and keeps the rest advertised", async () => {
    const daemon = await startDaemonWithFeaturesOff(" providerSubagentNesting , agentDetach ");

    const features = await readAdvertisedFeatures(daemon);

    expect(features && "providerSubagentNesting" in features).toBe(false);
    expect(features && "agentDetach" in features).toBe(false);
    expect(features?.providerSubagents).toBe(true);
    expect(features?.projectedSubagentTimeline).toBe(true);
  });

  test("fails startup on a name the daemon does not advertise", async () => {
    process.env[FEATURES_OFF_ENV_VAR] = "providerSubagentNestingg";

    await expect(createTestPaseoDaemon({ mcpEnabled: false, relayEnabled: false })).rejects.toThrow(
      /PASEO_FEATURES_OFF names features this daemon does not advertise/,
    );
  });
});
