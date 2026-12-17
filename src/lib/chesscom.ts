import type {
  ChessComProfile,
  PlayerGamesResult,
  PlayerRating,
  RawChessComGame,
} from "../types";
import { extractLinkTarget } from "./game";

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 0, code = "error") {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const USE_DIRECT_CHESSCOM = import.meta.env.VITE_STATIC_CHESSCOM === "1";
const CHESSCOM_API = "https://api.chess.com/pub";
const CHESSCOM_SITE = "https://www.chess.com";
const CORS_RELAYS = ["https://proxy.cors.dev/", "https://cors.page/"];

async function fetchJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new ApiError(
      "Chess.com did not answer. Check your internet connection and try again.",
      502,
      "network",
    );
  }

  if (!res.ok) {
    if (res.status === 404) {
      throw new ApiError(
        "We could not find that on chess.com. Check the spelling or the link and try again.",
        404,
        "not_found",
      );
    }
    if (res.status === 429) {
      throw new ApiError(
        "Chess.com is limiting requests right now. Wait a minute, then try again.",
        429,
        "rate_limited",
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new ApiError(
        "Chess.com refused that request. The game may be private or restricted.",
        403,
        "blocked",
      );
    }
    throw new ApiError("Chess.com could not complete that request. Try again in a moment.", 502, "upstream");
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError("Chess.com sent an unreadable answer. Try again in a moment.", 502, "upstream");
  }
}

/** Static hosting has no server, so chess.com is read through public CORS relays. */
async function relayGet<T>(targetUrl: string): Promise<T> {
  let lastError: ApiError | null = null;
  for (const relay of CORS_RELAYS) {
    try {
      return await fetchJson<T>(`${relay}${targetUrl}`);
    } catch (error) {
      lastError =
        error instanceof ApiError
          ? error
          : new ApiError("Chess.com could not complete that request. Try again in a moment.", 502, "upstream");
      if (lastError.status === 429) break;
    }
  }
  throw lastError ?? new ApiError("Chess.com did not answer. Check your internet connection and try again.", 502, "network");
}

async function getJson<T>(path: string): Promise<T> {
  if (USE_DIRECT_CHESSCOM) {
    if (path.startsWith("/api/chesscom/")) {
      return relayGet<T>(`${CHESSCOM_API}${path.slice("/api/chesscom".length)}`);
    }
    throw new ApiError("Unknown API route.", 404, "not_found");
  }

  let res: Response;
  try {
    res = await fetch(path, { headers: { Accept: "application/json" } });
  } catch {
    throw new ApiError("Could not reach the app server. Check your connection and try again.");
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const body = (data || {}) as { message?: string; error?: string };
    throw new ApiError(
      body.message || "Something went wrong while talking to chess.com. Try again in a moment.",
      res.status,
      body.error || "error",
    );
  }

  return data as T;
}

interface CallbackGame {
  pgnHeaders?: Record<string, unknown>;
  pgnheader?: Record<string, unknown>;
  uuid?: string;
  endTime?: number;
}

/** Static hosting has no server proxy, so game links are resolved in the browser. */
async function resolveGameDirect(kind: "live" | "daily", id: string): Promise<RawChessComGame> {
  let callback: { game?: CallbackGame } | null = null;
  const kinds = [kind, kind === "live" ? "daily" : "live"];

  for (const candidate of kinds) {
    const target = `${CHESSCOM_SITE}/callback/${candidate}/game/${id}`;
    try {
      const result = await relayGet<{ game?: CallbackGame }>(target);
      if (result?.game) {
        callback = result;
        break;
      }
    } catch {
      // A game is either live or daily. Try the other kind before giving up.
    }
  }

  if (!callback?.game) {
    throw new ApiError(
      "We could not open that game. Check that the link is complete and the game is finished and public.",
      404,
      "not_found",
    );
  }

  const game = callback.game;
  const headers = game.pgnHeaders || game.pgnheader || {};
  const rawDate = String(headers.Date || headers.UTCDate || "");
  const months: Array<[string, string]> = [];

  if (/^\d{4}\.\d{2}/.test(rawDate)) {
    const [year, month] = rawDate.split(".");
    months.push([year, month]);
  } else if (game.endTime) {
    const end = new Date(game.endTime * 1000);
    months.push([
      String(end.getUTCFullYear()),
      String(end.getUTCMonth() + 1).padStart(2, "0"),
    ]);
  }

  const endDate = String(headers.EndDate || "");
  if (/^\d{4}\.\d{2}/.test(endDate)) {
    const [year, month] = endDate.split(".");
    if (!months.some(([y, m]) => y === year && m === month)) {
      months.push([year, month]);
    }
  }

  if (months.length === 0) {
    throw new ApiError(
      "We could not read the date of that game. Try another game link.",
      404,
      "not_found",
    );
  }

  const names = [headers.White, headers.Black].filter(Boolean).map(String);

  for (const name of names) {
    for (const [year, month] of months) {
      const url = `${CHESSCOM_API}/player/${encodeURIComponent(name.toLowerCase())}/games/${year}/${month}`;
      let archive: { games?: RawChessComGame[] };
      try {
        archive = await relayGet<{ games?: RawChessComGame[] }>(url);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) continue;
        throw error;
      }

      const games = Array.isArray(archive?.games) ? archive.games : [];
      const found = games.find(
        (item) =>
          item?.url?.endsWith(`/${id}`) || (game.uuid && item?.uuid === game.uuid),
      );

      if (found?.pgn) return found;
    }
  }

  throw new ApiError(
    "We found the game, but its moves are not in the public archive. It may be private or still in progress.",
    404,
    "not_found",
  );
}

export function cleanUsernameInput(input: string): string {
  let value = input.trim();
  if (!value) return "";
  const profileMatch = value.match(/chess\.com\/member\/([^/?#\s]+)/i);
  if (profileMatch) {
    try {
      value = decodeURIComponent(profileMatch[1]);
    } catch {
      value = profileMatch[1];
    }
  }
  return value.replace(/^@+/, "").trim();
}

export function isValidUsername(username: string): boolean {
  return /^[A-Za-z0-9_-]{2,30}$/.test(username);
}

function ratingFromStats(stats: Record<string, unknown> | null, key: string): number | null {
  const entry = stats?.[key] as { last?: { rating?: number } } | undefined;
  const rating = entry?.last?.rating;
  return typeof rating === "number" && rating > 0 ? Math.round(rating) : null;
}

function ratingsFromStats(stats: Record<string, unknown> | null): PlayerRating[] {
  if (!stats) return [];
  const entries: PlayerRating[] = [];
  const keys: Array<[string, string]> = [
    ["chess_rapid", "Rapid"],
    ["chess_blitz", "Blitz"],
    ["chess_bullet", "Bullet"],
    ["chess_daily", "Daily"],
  ];
  for (const [key, label] of keys) {
    const value = ratingFromStats(stats, key);
    if (value !== null) entries.push({ label, value });
  }
  return entries;
}

function monthLabelFromUrl(url: string): string {
  const match = url.match(/\/games\/(\d{4})\/(\d{2})/);
  if (!match) return "Recent games";
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

export async function fetchPlayerGames(
  rawInput: string,
  onPhase?: (phase: string) => void,
): Promise<PlayerGamesResult> {
  const username = cleanUsernameInput(rawInput);
  if (!username) {
    throw new ApiError("Enter a chess.com username or paste a profile link.", 400, "bad_request");
  }
  if (!isValidUsername(username)) {
    throw new ApiError(
      "That does not look like a chess.com username. Use letters, numbers, hyphens or underscores.",
      400,
      "bad_request",
    );
  }

  onPhase?.("Finding player…");
  let profile: ChessComProfile;
  try {
    profile = await getJson<ChessComProfile>(`/api/chesscom/player/${encodeURIComponent(username)}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      throw new ApiError(
        `We could not find “${username}” on chess.com. Check the spelling and try again.`,
        404,
        "not_found",
      );
    }
    throw error;
  }

  onPhase?.("Checking ratings…");
  let stats: Record<string, unknown> | null = null;
  try {
    stats = await getJson<Record<string, unknown>>(
      `/api/chesscom/player/${encodeURIComponent(username)}/stats`,
    );
  } catch {
    stats = null;
  }

  onPhase?.("Finding recent games…");
  let archives: string[] = [];
  try {
    const archiveData = await getJson<{ archives?: string[] }>(
      `/api/chesscom/player/${encodeURIComponent(username)}/games/archives`,
    );
    archives = Array.isArray(archiveData.archives) ? archiveData.archives : [];
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      throw new ApiError(
        `We could not find any games for “${username}”. Check the spelling and try again.`,
        404,
        "not_found",
      );
    }
    throw error;
  }

  if (archives.length === 0) {
    throw new ApiError(`“${username}” has no public chess.com games yet.`, 404, "not_found");
  }

  const recentArchives = archives.slice(-4).reverse();
  let games: RawChessComGame[] = [];
  let monthUrl = "";

  for (const archiveUrl of recentArchives) {
    let path = "";
    try {
      const parsed = new URL(archiveUrl);
      if (parsed.hostname.endsWith("chess.com") && parsed.pathname.startsWith("/pub/player/")) {
        path = parsed.pathname.replace(/^\/pub/, "");
      }
    } catch {
      path = "";
    }
    if (!path) continue;

    onPhase?.("Loading recent games…");
    const monthData = await getJson<{ games?: RawChessComGame[] }>(`/api/chesscom${path}`);
    const standardGames = (monthData.games || []).filter(
      (game) => Boolean(game?.pgn) && (!game.rules || game.rules === "chess"),
    );
    if (standardGames.length > 0) {
      games = standardGames;
      monthUrl = archiveUrl;
      break;
    }
  }

  if (games.length === 0) {
    throw new ApiError(
      `We could not find any standard games for “${username}” in recent months.`,
      404,
      "not_found",
    );
  }

  games.sort((a, b) => (b.end_time || 0) - (a.end_time || 0));

  return {
    profile,
    ratings: ratingsFromStats(stats),
    games: games.slice(0, 12),
    monthLabel: monthLabelFromUrl(monthUrl),
  };
}

export async function fetchGameFromLink(link: string): Promise<RawChessComGame> {
  const target = extractLinkTarget(link);
  if (!target) {
    throw new ApiError(
      "Paste a chess.com game link, like https://www.chess.com/game/189888006122 or https://www.chess.com/game/live/189888006122.",
      400,
      "bad_request",
    );
  }

  const game = USE_DIRECT_CHESSCOM
    ? await resolveGameDirect(target.kind, target.id)
    : await getJson<RawChessComGame>(`/api/game/${target.kind}/${target.id}`);
  if (!game?.pgn) {
    throw new ApiError("We found the game, but it has no moves to review.", 404, "not_found");
  }
  return game;
}
