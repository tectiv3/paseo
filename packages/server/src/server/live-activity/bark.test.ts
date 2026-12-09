import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";

import {
  BarkDelivery,
  parseBarkURL,
  type NotificationDecision,
  type ScheduleResultPayload,
} from "./bark.js";

const key = "private_test_key_DO_NOT_ECHO";
const pushURL = `https://api.day.app/${key}/sample-title/sample-body?url=https://example.org`;

interface Fixture {
  home: string;
  bark: BarkDelivery;
  create: () => BarkDelivery;
  calls: { url: string; input: RequestInit }[];
  advance: () => void;
  now: () => number;
  fail: (value: () => Promise<Response>) => void;
}

async function fixture(): Promise<Fixture> {
  const home = await mkdtemp(join(tmpdir(), "paseo-bark-test-"));
  onTestFinished(() => rm(home, { recursive: true, force: true }));
  let now = Date.parse("2026-11-10T12:00:00Z");
  let response = () =>
    Promise.resolve(new Response(JSON.stringify({ code: 200 }), { status: 200 }));
  const calls: { url: string; input: RequestInit }[] = [];
  const request: typeof fetch = async (url, input) => {
    calls.push({ url: String(url), input: input as RequestInit });
    return response();
  };
  const create = () => new BarkDelivery(join(home, "live-activity"), request, () => now);
  const bark = create();
  await bark.ready;
  return {
    home,
    bark,
    create,
    calls,
    advance: () => {
      now += 1000;
    },
    now: () => now,
    fail: (value) => {
      response = value;
    },
  };
}

function scheduleResult(runId: string, status: "succeeded" | "failed"): ScheduleResultPayload {
  const failed = status === "failed";
  return {
    aps: {
      alert: {
        title: `计划任务${failed ? "失败" : "完成"} · 每日同步`,
        body: failed ? "Token quota exceeded" : "两个仓库已更新",
      },
      sound: "default",
      category: "paseo.schedule-result",
      "thread-id": "host-a:schedule:task-a",
    },
    reason: "schedule_result",
    serverId: "host-a",
    scheduleId: "task-a",
    runId,
  };
}

test("a pasted Bark test URL becomes an HTTPS POST endpoint; unsafe addresses are rejected without echoing secrets", () => {
  expect(parseBarkURL(`  ${pushURL}\n`)).toEqual({
    endpoint: "https://api.day.app/push",
    deviceKey: key,
  });
  for (const url of [
    `http://api.day.app/${key}`,
    `https://user:${key}@api.day.app/key`,
    "file:///tmp/a",
    "not-a-url",
    "https://api.day.app/",
    "https://api.day.app/push",
    "https://api.day.app/key%2fpath",
  ]) {
    let rejected: unknown;
    try {
      parseBarkURL(url);
    } catch (error) {
      rejected = error;
    }
    expect(rejected).toBeInstanceOf(Error);
    expect((rejected as Error).message.includes(key)).toBe(false);
  }
});

test("the conversation opt-in survives a restart and only sends new completions with a conversation link", async () => {
  const f = await fixture();
  await f.bark.configure("host-a", pushURL);
  const target = f.bark.targetFor("host-a");
  expect(target).not.toBeNull();
  const event = (): NotificationDecision => ({
    agentId: "chat-a",
    reason: "finished",
    timestamp: new Date(f.now()).toISOString(),
    notification: { title: "完成 · 登录修复", body: "已修复并通过验证。" },
  });
  expect(await f.bark.sendCompletion(target as string, "host-a", event())).toBe(false);
  const old = event();
  f.advance();
  const status = await f.bark.setNotifyOnFinish("host-a", true);
  expect(status.notifyOnFinish).toBe(true);
  expect(JSON.stringify(status).includes(key)).toBe(false);
  const restored = f.create();
  await restored.ready;
  expect(restored.completionTargetFor("host-a")).toBe(target);
  expect(await restored.sendCompletion(target as string, "host-a", old)).toBe(false);
  expect(await restored.sendCompletion(target as string, "host-b", event())).toBe(false);
  expect(
    await restored.sendCompletion(target as string, "host-a", { ...event(), reason: "permission" }),
  ).toBe(false);
  expect(
    await restored.sendCompletion(target as string, "host-a", { ...event(), reason: "error" }),
  ).toBe(false);
  expect(await restored.sendCompletion(target as string, "host-a", event())).toBe(true);
  const body = JSON.parse(f.calls[0].input.body as string);
  expect(body.title).toBe(event().notification.title);
  expect(body.body).toBe(event().notification.body);
  expect(body.group).toBe("Paseo 会话");
  expect(body.url).toBe("paseonative://agent/host-a/chat-a");
  await restored.sendCompletion(target as string, "host-a", event());
  expect(JSON.parse(f.calls[1].input.body as string).id).toBe(body.id);
  f.advance();
  await restored.sendCompletion(target as string, "host-a", event());
  expect(JSON.parse(f.calls[2].input.body as string).id).not.toBe(body.id);
  await restored.configure("host-a", pushURL);
  expect(restored.status().notifyOnFinish).toBe(true);
  await restored.setNotifyOnFinish("host-a", false);
  const disabled = event();
  f.advance();
  await restored.setNotifyOnFinish("host-a", true);
  expect(await restored.sendCompletion(target as string, "host-a", disabled)).toBe(false);
  await restored.configure("host-a", "https://api.day.app/replacement-key");
  // A new recipient must opt in separately
  expect(restored.status().notifyOnFinish).toBe(false);
});

test("an older Bark configuration defaults conversations off while keeping scheduled results configured", async () => {
  const f = await fixture();
  await f.bark.configure("host-a", pushURL);
  const path = join(f.home, "live-activity", "bark.json");
  const config = JSON.parse(await readFile(path, "utf8"));
  delete config.completionEnabledAt;
  await writeFile(path, JSON.stringify(config));
  const restored = f.create();
  await restored.ready;
  expect(restored.status().notifyOnFinish).toBe(false);
  expect(restored.targetFor("host-a")).not.toBeNull();
});

test("configuration is private, host-scoped, durable, and removal survives a restart", async () => {
  const f = await fixture();
  expect(f.bark.targetFor("host-a")).toBeNull();
  const saved = await f.bark.configure("host-a", pushURL);
  expect(saved.configured).toBe(true);
  expect(saved.serverURL).toBe("https://api.day.app");
  expect(JSON.stringify(saved).includes(key)).toBe(false);
  expect(f.bark.targetFor("other-host")).toBeNull();
  const target = f.bark.targetFor("host-a");
  const since = f.bark.availableSince(target as string);
  f.advance();
  await f.bark.configure("host-a", pushURL);
  // Re-saving the same destination does not skip pending runs
  expect(f.bark.availableSince(target as string)).toBe(since);
  const path = join(f.home, "live-activity", "bark.json");
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect(JSON.parse(await readFile(path, "utf8")).deviceKey).toBe(key);
  const restored = f.create();
  await restored.ready;
  expect(restored.targetFor("host-a")).toBe(target);
  await restored.clear();
  const empty = f.create();
  await empty.ready;
  expect(empty.status().configured).toBe(false);
});

test("a corrupt or unknown-version bark.json counts as unconfigured and can be overwritten", async () => {
  const f = await fixture();
  await f.bark.configure("host-a", pushURL);
  const path = join(f.home, "live-activity", "bark.json");
  await writeFile(path, JSON.stringify({ version: 2, serverId: "host-a" }));
  const broken = f.create();
  await broken.ready;
  expect(broken.status().configured).toBe(false);
  expect(broken.loadError).toBeTruthy();
  expect((broken.loadError as string).includes(key)).toBe(false);
  await broken.configure("host-a", pushURL);
  expect(broken.status().configured).toBe(true);
  await writeFile(path, "{not json");
  const cleared = f.create();
  await cleared.ready;
  await cleared.clear();
  expect(f.create().status().configured).toBe(false);
});

test("successful and failed schedule results send readable messages and task-history deep links", async () => {
  const f = await fixture();
  await f.bark.configure("host-a", pushURL);
  for (const status of ["succeeded", "failed"] as const) {
    const payload = scheduleResult(status, status);
    expect(await f.bark.sendResult(f.bark.targetFor("host-a") as string, payload, status)).toBe(
      true,
    );
    const { url, input } = f.calls.at(-1) as { url: string; input: RequestInit };
    const body = JSON.parse(input.body as string);
    expect(url).toBe("https://api.day.app/push");
    expect(input.method).toBe("POST");
    expect(input.redirect).toBe("error");
    expect(body.device_key).toBe(key);
    expect(body.id).toBe(status);
    expect(body.body).toBe(payload.aps.alert.body);
    const link = new URL(body.url);
    expect(link.protocol).toBe("paseonative:");
    expect(link.hostname).toBe("schedule");
    expect(link.searchParams.get("serverId")).toBe("host-a");
    expect(link.searchParams.get("scheduleId")).toBe("task-a");
  }
  expect(await f.bark.sendResult("stale-target", scheduleResult("stale", "failed"), "stale")).toBe(
    false,
  );
  expect(f.calls.length).toBe(2);
});

test("test notifications distinguish HTTP / API / transport failures and never expose response secrets", async () => {
  const f = await fixture();
  await f.bark.configure("host-a", pushURL);
  expect((await f.bark.test("host-a")).ok).toBe(true);
  expect(JSON.parse(f.calls[0].input.body as string).url).toBeUndefined();
  const failures = [
    () =>
      Promise.resolve(new Response(JSON.stringify({ code: 400, message: key }), { status: 200 })),
    () =>
      Promise.resolve(new Response(JSON.stringify({ code: 500, message: key }), { status: 500 })),
    () => Promise.resolve(new Response("<html>not a Bark server</html>", { status: 200 })),
    () => Promise.reject(new Error(key)),
  ];
  for (const response of failures) {
    f.fail(response);
    const result = await f.bark.test("host-a");
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result).includes(key)).toBe(false);
    expect(JSON.stringify(f.bark.status()).includes(key)).toBe(false);
  }
});
