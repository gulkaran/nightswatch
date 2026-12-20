import { type CreateBoardRequest, SOURCE_REGISTRY } from "@nightswatch/shared";
import { type AtsFetchOptions, humanizeBoardToken } from "../ats/client.js";
import { BOARD_PROBERS, type ParsedBoardUrl, parseBoardUrl } from "../ats/harvest/probers.js";
import { startupJob } from "../ats/tenants/yc.js";

export class BoardNotFoundError extends Error {
  constructor(board: ParsedBoardUrl) {
    super(`No ${SOURCE_REGISTRY[board.source].label} board named "${board.boardToken}"`);
    this.name = "BoardNotFoundError";
  }
}

/** The board a manual add names, or null when its URL is not a supported board host. */
export async function boardFromRequest(
  request: CreateBoardRequest,
  options: AtsFetchOptions = {},
): Promise<ParsedBoardUrl | null> {
  if ("url" in request) {
    const url = URL.parse(request.url);
    if (!url) return null;
    const job = await startupJob(url, options);
    return job ? { source: "yc", boardToken: job.company.slug } : parseBoardUrl(request.url);
  }
  const { source, boardToken } = request;
  const pattern = BOARD_PROBERS[source].crawlPatterns[0];
  if (!pattern) return null;
  if (pattern.kind === "path") {
    if (!/^[\w-][\w.-]*$/i.test(boardToken)) return null;
    const path = source === "yc" ? `companies/${boardToken.toLowerCase()}` : boardToken;
    return parseBoardUrl(`https://${pattern.host}/${path}`);
  }
  let path: string;
  if (source === "workday" || source === "oracle") {
    const match = /^([a-z0-9.-]+)\/([\w.-]+)$/i.exec(boardToken);
    if (!match) return null;
    path =
      source === "oracle"
        ? `${match[1]}/hcmUI/CandidateExperience/en/sites/${match[2]}`
        : boardToken;
  } else {
    if (!/^[a-z0-9][a-z0-9.-]*$/i.test(boardToken)) return null;
    const slug = source === "icims" ? `careers-${boardToken}` : boardToken;
    path = boardToken.includes(".") ? boardToken : `${slug}.${pattern.domain}`;
  }
  const parsed = parseBoardUrl(`https://${path}`);
  return parsed?.source === source ? parsed : null;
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
