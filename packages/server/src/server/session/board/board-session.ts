import type pino from "pino";
import type { SessionInboundMessage, SessionOutboundMessage } from "../../messages.js";
import { BOARD_URL, locateBoard, type BoardLocation } from "../../board/board-locate.js";

export interface BoardSessionOptions {
  emit(message: SessionOutboundMessage): void;
  /** Defaults to the loopback probe; tests substitute a stub. */
  locate?: (paths: string[]) => Promise<BoardLocation>;
  logger: pino.Logger;
}

export class BoardSession {
  private readonly locate: (paths: string[]) => Promise<BoardLocation>;

  constructor(private readonly options: BoardSessionOptions) {
    this.locate = options.locate ?? locateBoard;
  }

  // An unreachable board is a normal answer, not an rpc_error: clients keep a single unavailable branch
  // that renders `reachable: false` plus the reason.
  async handleLocateRequest(
    msg: Extract<SessionInboundMessage, { type: "board.locate.request" }>,
  ): Promise<void> {
    try {
      const location = await this.locate(msg.paths ?? []);
      this.options.emit({
        type: "board.locate.response",
        payload: { requestId: msg.requestId, ...location },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.options.logger.error({ err: error }, "Failed to locate the board");
      this.options.emit({
        type: "board.locate.response",
        payload: {
          requestId: msg.requestId,
          url: BOARD_URL,
          reachable: false,
          error: message,
          project: null,
        },
      });
    }
  }
}
