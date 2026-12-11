import { generateKeyPairSync, verify, type KeyObject } from "node:crypto";
import { expect, test } from "vitest";

import {
  ApnsClient,
  COLLAPSE_ID_MAX_BYTES,
  loadPrivateKey,
  requestHeaders,
  signJwt,
  truncateCollapseId,
  validateKey,
} from "./apns-client.js";

const T0 = Date.parse("2026-11-04T10:00:00Z");

function ecKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    privateKey,
    publicKey,
    pem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

test("JWT: ES256 signature verifies, invalid keys throw without echoing the key material", () => {
  const { publicKey, pem } = ecKeyPair();
  const jwt = signJwt(loadPrivateKey(pem), "TEAM123456", "KEY1234567", T0);
  const [h, c, s] = jwt.split(".");
  expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({
    alg: "ES256",
    kid: "KEY1234567",
  });
  expect(JSON.parse(Buffer.from(c, "base64url").toString())).toEqual({
    iss: "TEAM123456",
    iat: T0 / 1000,
  });
  expect(
    verify(
      "sha256",
      Buffer.from(`${h}.${c}`),
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(s, "base64url"),
    ),
  ).toBe(true);
  expect(validateKey({ teamId: "TEAM123456", keyId: "KEY1234567", p8: pem }).keyId).toBe(
    "KEY1234567",
  );
  let unparsable: unknown;
  try {
    validateKey({ teamId: "TEAM123456", keyId: "KEY1234567", p8: "SECRET-NOT-PEM" });
  } catch (error) {
    unparsable = error;
  }
  expect(unparsable).toBeInstanceOf(Error);
  expect((unparsable as Error).message).toMatch(/无法解析/);
  expect((unparsable as Error).message.includes("SECRET")).toBe(false);
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  expect(() => validateKey({ teamId: "TEAM123456", keyId: "KEY1234567", p8: rsa })).toThrow(
    /P-256/,
  );
});

test("headers: alert uses the bundleId as topic with priority 10; the Live Activity topic keeps its suffix", () => {
  const h = requestHeaders("ab".repeat(32), "jwt", "com.example.app", 10, 42, {
    pushType: "alert",
    collapseId: "agent-1",
  });
  expect(h["apns-push-type"]).toBe("alert");
  expect(h["apns-topic"]).toBe("com.example.app");
  expect(h["apns-priority"]).toBe("10");
  expect(h["apns-collapse-id"]).toBe("agent-1");
  const la = requestHeaders("ab", "jwt", "com.example.app", 5, 1);
  expect(la["apns-push-type"]).toBe("liveactivity");
  expect(la["apns-topic"]).toBe("com.example.app.push-type.liveactivity");
  expect("apns-collapse-id" in la).toBe(false);
});

test("collapse-id: kept up to 64 bytes, truncated at 64 bytes on a character boundary", () => {
  const at = "x".repeat(COLLAPSE_ID_MAX_BYTES);
  const header = (collapseId: string) =>
    requestHeaders("ab", "jwt", "com.example.app", 10, 1, { pushType: "alert", collapseId })[
      "apns-collapse-id"
    ];
  expect(header(at)).toBe(at);
  const long = "x".repeat(100);
  expect(header(long)).toBe("x".repeat(64));
  expect(Buffer.byteLength(header(long) as string, "utf8")).toBe(64);
  // A multi-byte character is never split
  const emoji = "🔑".repeat(20);
  const clippedEmoji = header(emoji) as string;
  expect(Buffer.byteLength(clippedEmoji, "utf8")).toBe(64);
  expect(clippedEmoji).toBe("🔑".repeat(16));
  expect(clippedEmoji).not.toContain("\uFFFD");
  expect(header(`a${emoji}`)).toBe("a" + "🔑".repeat(15));
  expect(truncateCollapseId("short")).toBe("short");
});

test("JWT cache: reused inside its 50-minute window, refreshed after it", () => {
  const { pem } = ecKeyPair();
  let now = T0;
  let signed = 0;
  const client = new ApnsClient({
    now: () => now,
    signer: (_key: KeyObject, teamId: string, keyId: string) =>
      `jwt-${teamId}-${keyId}-${++signed}`,
  });
  client.setKeys({ development: { teamId: "TEAM123456", keyId: "KEY1234567", p8: pem } });
  expect(client.authToken("development")).toBe("jwt-TEAM123456-KEY1234567-1");
  now += 49 * 60 * 1000;
  expect(client.authToken("development")).toBe("jwt-TEAM123456-KEY1234567-1");
  expect(signed).toBe(1);
  now += 2 * 60 * 1000;
  expect(client.authToken("development")).toBe("jwt-TEAM123456-KEY1234567-2");
  expect(signed).toBe(2);
  // Replacing the keys drops the cache
  client.setKeys({ development: { teamId: "TEAM123456", keyId: "KEY7654321", p8: pem } });
  expect(client.authToken("development")).toBe("jwt-TEAM123456-KEY7654321-3");
  client.close();
});

test("an unconfigured environment is reported, not thrown; heads come only from configured keys", async () => {
  const { pem } = ecKeyPair();
  const client = new ApnsClient();
  client.setKeys({ development: { teamId: "TEAM123456", keyId: "DEVKEY1234", p8: pem } });
  expect(client.configured).toBe(true);
  expect(client.configuredFor("development")).toBe(true);
  expect(client.configuredFor("production")).toBe(false);
  expect(() => client.authToken("production")).toThrow(/未配置 production/);
  const result = await client.send("production", "ab".repeat(32), "com.example.app", 5, {});
  expect(result.ok).toBe(false);
  expect(result.status).toBeNull();
  expect(result.reason).toMatch(/未配置 production/);
  client.close();
});
