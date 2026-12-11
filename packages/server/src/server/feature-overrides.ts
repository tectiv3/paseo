/**
 * Test hook: advertise features as absent.
 *
 * `PASEO_FEATURES_OFF=providerSubagentNesting,agentDetach` removes those keys from
 * `serverInfo.features` so a client's feature-gating paths can be exercised against a
 * real socket instead of a hand-built fixture.
 *
 * **Advertise-only.** The daemon keeps running the code behind every flag; only the
 * advertisement changes. Gating behaviour server-side as well would make the env var a
 * behaviour switch that clients cannot see, and the gate under test is the client's.
 */
export const FEATURES_OFF_ENV_VAR = "PASEO_FEATURES_OFF";

/**
 * Parses the env var against the names this daemon actually advertises.
 *
 * Unknown names throw: a test that "disables" a misspelled feature would otherwise pass
 * while changing nothing.
 */
export function resolveFeaturesOff(
  raw: string | undefined,
  advertisedFeatures: readonly string[],
): ReadonlySet<string> {
  const names = (raw ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name.length > 0);
  if (names.length === 0) {
    return new Set();
  }
  const unknown = names.filter((name) => !advertisedFeatures.includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `${FEATURES_OFF_ENV_VAR} names features this daemon does not advertise: ${unknown.join(", ")}. ` +
        `Use comma-separated serverInfo.features keys; this build advertises ${advertisedFeatures.length}.`,
    );
  }
  return new Set(names);
}

/** Drops the disabled keys. Feature values are optional on the wire, so absence is the signal. */
export function omitDisabledFeatures<F extends Record<string, unknown>>(
  features: F,
  disabled: ReadonlySet<string>,
): F {
  for (const name of disabled) {
    delete features[name];
  }
  return features;
}
