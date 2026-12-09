import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { fileSize, findSessionFile, providerKind, readTurnLog } from "./session-log-locator.js";

describe("providerKind", () => {
  test("only maps the providers whose session logs this feature can read", () => {
    expect(providerKind("claude")).toBe("claude");
    expect(providerKind("codex")).toBe("codex");
    // Provider ids can be namespaced; the base provider decides the log format.
    expect(providerKind("claude/some-variant")).toBe("claude");
    expect(providerKind("codex/some-variant")).toBe("codex");
    expect(providerKind("opencode")).toBeNull();
    expect(providerKind("claude-code")).toBeNull();
    expect(providerKind("")).toBeNull();
  });
});

describe("findSessionFile", () => {
  let home: string;
  let previousClaudeConfigDir: string | undefined;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "turn-speed-locator-"));
    previousClaudeConfigDir = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = home;
  });

  afterEach(async () => {
    if (previousClaudeConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = previousClaudeConfigDir;
    await rm(home, { recursive: true, force: true });
  });

  test("rejects a session id that could escape the log directory", async () => {
    await expect(
      findSessionFile("claude", "../../etc/passwd", "/Users/me/project"),
    ).resolves.toBeNull();
    await expect(findSessionFile("claude", "a/b", "/Users/me/project")).resolves.toBeNull();
    await expect(findSessionFile("claude", "a.b", "/Users/me/project")).resolves.toBeNull();
    await expect(findSessionFile("codex", "..", "/Users/me/project")).resolves.toBeNull();
  });

  test("finds the Claude log under the encoded cwd project", async () => {
    const sessionId = "11111111-2222-3333-4444-555555555555";
    const cwd = "/Users/me/my project";
    const projectDir = join(home, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
    await mkdir(projectDir, { recursive: true });
    const file = join(projectDir, `${sessionId}.jsonl`);
    const content = '{"type":"user"}\n';
    await writeFile(file, content, "utf8");

    await expect(findSessionFile("claude", sessionId, cwd)).resolves.toBe(file);
    await expect(fileSize(file)).resolves.toBe(Buffer.byteLength(content));
  });

  test("falls back to scanning the project directories when the cwd guess misses", async () => {
    const sessionId = "99999999-2222-3333-4444-555555555555";
    const projectDir = join(home, "projects", "-some-other-project");
    await mkdir(projectDir, { recursive: true });
    const file = join(projectDir, `${sessionId}.jsonl`);
    await writeFile(file, "", "utf8");

    await expect(findSessionFile("claude", sessionId, "/Users/me/moved-project")).resolves.toBe(
      file,
    );
  });

  test("returns null when no log exists for the session", async () => {
    await expect(
      findSessionFile("claude", "00000000-0000-0000-0000-000000000000", "/Users/me/project"),
    ).resolves.toBeNull();
  });
});

describe("readTurnLog", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "turn-speed-read-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("reads back from the offset so the turn's first request is included", async () => {
    const file = join(dir, "session.jsonl");
    const first = `{"type":"user","n":1}\n`;
    await writeFile(file, first, "utf8");
    const offset = await fileSize(file);
    await writeFile(file, `${first}{"type":"assistant","n":2}\n`, "utf8");

    const text = await readTurnLog(file, offset);

    expect(text).toContain('"n":1');
    expect(text).toContain('"n":2');
  });

  test("reads the tail of the file when the start offset is unknown", async () => {
    const file = join(dir, "session.jsonl");
    await writeFile(file, '{"type":"user","n":1}\n{"type":"assistant","n":2}\n', "utf8");

    const text = await readTurnLog(file, null);

    expect(text).toBe('{"type":"user","n":1}\n{"type":"assistant","n":2}\n');
  });
});
