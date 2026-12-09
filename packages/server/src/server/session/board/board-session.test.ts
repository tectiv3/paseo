import pino from "pino";
import { expect, test } from "vitest";
import type { SessionOutboundMessage } from "../../messages.js";
import { BOARD_URL } from "../../board/board-locate.js";
import { BoardSession } from "./board-session.js";

test("answers with the located board", async () => {
  const emitted: SessionOutboundMessage[] = [];
  const probed: string[][] = [];
  const board = new BoardSession({
    emit: (message) => emitted.push(message),
    locate: async (paths) => {
      probed.push(paths);
      return { url: BOARD_URL, reachable: true, project: "repo/sub" };
    },
    logger: pino({ level: "silent" }),
  });

  await board.handleLocateRequest({
    type: "board.locate.request",
    requestId: "locate",
    paths: ["/repo/sub"],
  });

  expect(probed).toEqual([["/repo/sub"]]);
  expect(emitted).toEqual([
    {
      type: "board.locate.response",
      payload: {
        requestId: "locate",
        url: BOARD_URL,
        reachable: true,
        project: "repo/sub",
      },
    },
  ]);
});

test("probes without paths when the request omits them", async () => {
  const emitted: SessionOutboundMessage[] = [];
  const probed: string[][] = [];
  const board = new BoardSession({
    emit: (message) => emitted.push(message),
    locate: async (paths) => {
      probed.push(paths);
      return { url: BOARD_URL, reachable: true, project: null };
    },
    logger: pino({ level: "silent" }),
  });

  await board.handleLocateRequest({ type: "board.locate.request", requestId: "probe" });

  expect(probed).toEqual([[]]);
  expect(emitted[0]).toMatchObject({ type: "board.locate.response", payload: { project: null } });
});

test("reports an unexpected failure as unreachable instead of an rpc_error", async () => {
  const emitted: SessionOutboundMessage[] = [];
  const board = new BoardSession({
    emit: (message) => emitted.push(message),
    locate: async () => {
      throw new Error("token file unreadable");
    },
    logger: pino({ level: "silent" }),
  });

  await board.handleLocateRequest({ type: "board.locate.request", requestId: "failed" });

  expect(emitted).toEqual([
    {
      type: "board.locate.response",
      payload: {
        requestId: "failed",
        url: BOARD_URL,
        reachable: false,
        error: "token file unreadable",
        project: null,
      },
    },
  ]);
});
