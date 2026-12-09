import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { BOARD_URL, locateBoard } from "./board-locate.js";

interface Reply {
  status: number;
  body: string;
}

const defaultReply: Reply = { status: 200, body: JSON.stringify({ projects: [] }) };
let reply: () => Reply = () => defaultReply;
const authorizations: Array<string | undefined> = [];

let server: Server;
let root: string;
let outer: string;
let inner: string;
let other: string;
let unrelated: string;
const originalHome = process.env.HOME;

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res) => {
    authorizations.push(req.headers.authorization);
    const { status, body } = reply();
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(7788, "127.0.0.1", resolve);
  });

  root = await realpath(await mkdtemp(join(tmpdir(), "board-locate-")));
  outer = join(root, "outer");
  inner = join(outer, "inner");
  other = join(outer, "other");
  unrelated = join(root, "unrelated");
  await mkdir(inner, { recursive: true });
  await mkdir(other, { recursive: true });
  await mkdir(unrelated, { recursive: true });
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
});

afterEach(() => {
  reply = () => defaultReply;
  delete process.env.BOARD_TOKEN;
  process.env.HOME = originalHome;
});

function projects(rows: unknown[]): void {
  reply = () => ({ status: 200, body: JSON.stringify({ projects: rows }) });
}

describe("locateBoard", () => {
  test("resolves the longest matching project and skips stale rows", async () => {
    projects([
      { name: "shell", path: outer },
      { name: "shell/inner", path: inner },
      { name: "shell/gone", path: join(root, "gone"), missing: true },
      { name: "pathless", path: "" },
    ]);

    expect(await locateBoard([inner])).toEqual({
      url: BOARD_URL,
      reachable: true,
      project: "shell/inner",
    });
    expect(await locateBoard([other])).toEqual({
      url: BOARD_URL,
      reachable: true,
      project: "shell",
    });
  });

  test("takes the first path that matches", async () => {
    projects([{ name: "shell", path: outer }]);
    expect(await locateBoard([unrelated, other])).toEqual({
      url: BOARD_URL,
      reachable: true,
      project: "shell",
    });
  });

  test("stays reachable with no project when nothing matches", async () => {
    projects([{ name: "shell", path: outer }]);
    expect(await locateBoard([unrelated])).toEqual({
      url: BOARD_URL,
      reachable: true,
      project: null,
    });
  });

  test("surfaces a non-OK status as unreachable", async () => {
    reply = () => ({ status: 500, body: "boom" });
    expect(await locateBoard([other])).toEqual({
      url: BOARD_URL,
      reachable: false,
      error: "HTTP 500",
      project: null,
    });
  });

  test("sends BOARD_TOKEN when the environment sets it", async () => {
    process.env.BOARD_TOKEN = "env-token";
    await locateBoard([]);
    expect(authorizations.at(-1)).toBe("Bearer env-token");
  });

  test("falls back to ~/.project-board/token", async () => {
    const home = join(root, "home");
    await mkdir(join(home, ".project-board"), { recursive: true });
    await writeFile(join(home, ".project-board", "token"), "file-token\n");
    process.env.HOME = home;
    await locateBoard([]);
    expect(authorizations.at(-1)).toBe("Bearer file-token");
  });

  test("sends no authorization header without a token", async () => {
    process.env.HOME = join(root, "no-token-home");
    await locateBoard([]);
    expect(authorizations.at(-1)).toBeUndefined();
  });
});
