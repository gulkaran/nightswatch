import { type CreateBoardRequest, SOURCE_REGISTRY } from "@nightswatch/shared";
import { type AtsFetchOptions, humanizeBoardToken } from "../ats/client.js";
import { BOARD_PROBERS, type ParsedBoardUrl, parseBoardUrl } from "../ats/harvest/probers.js";

export class BoardNotFoundError extends Error {
  constructor(board: ParsedBoardUrl) {
    super(`No ${SOURCE_REGISTRY[board.source].label} board named "${board.boardToken}"`);
    this.name = "BoardNotFoundError";
  }
}

/** The board a manual add names, or null when its URL is not a supported board host. */
export function boardFromRequest(request: CreateBoardRequest): ParsedBoardUrl | null {
  return "url" in request
    ? parseBoardUrl(request.url)
    : { source: request.source, boardToken: request.boardToken };
}

/**
 * The employer name for a manual board, read from the live board. Manual boards skip the
 * North America gate, so a board with no open postings is still accepted. A transient probe
 * failure falls back to the humanized token rather than refusing the user's board.
 */
export async function resolveBoardCompany(
  board: ParsedBoardUrl,
  options: AtsFetchOptions,
): Promise<string> {
  const prober = BOARD_PROBERS[board.source];
  const probe = await prober.probe(board.boardToken, options);
  if (probe.kind === "missing") {
    throw new BoardNotFoundError(board);
  }
  const listed = probe.kind === "live" ? probe.listedCompany : null;
  const resolved =
    listed ??
    (probe.kind === "failed" ? null : await prober.resolveCompany(board.boardToken, options));
  return resolved ?? humanizeBoardToken(board.boardToken);
}
