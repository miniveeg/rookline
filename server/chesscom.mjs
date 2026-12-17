import fs from "node:fs";
import path from "node:path";

const CHESSCOM_API = "https://api.chess.com/pub";
const CHESSCOM_SITE = "https://www.chess.com";
const USER_AGENT = "RooklineChessReview/1.0 (contact: hello@rookline.app)";
const CACHE_TTL_MS = 5 * 60 * 1000;

const cache = new Map();

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expires) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

async function cached(key, loader, ttl = CACHE_TTL_MS) {
  const hit = cacheGet(key);
  if (hit !== undefined) return hit;
  const value = await loader();
  cache.set(key, { value, expires: Date.now() + ttl });
  return value;
}

async function fetchChess(url) {
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res;
    try {
      res = await fetch(url, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      lastError = error;
      if (attempt === 0) {
        await sleep(600);
        continue;
      }
      throw new HttpError(
        502,
        "network",
        "Chess.com did not answer. Check your internet connection and try again.",
      );
    }

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (res.ok) return body;

    if (res.status === 429 && attempt === 0) {
      await sleep(1500);
      continue;
    }

    if (res.status === 404) {
      throw new HttpError(
        404,
        "not_found",
        "We could not find that on chess.com. Check the spelling or the link and try again.",
      );
    }
    if (res.status === 429) {
      throw new HttpError(
        429,
        "rate_limited",
        "Chess.com is limiting requests right now. Wait a minute, then try again.",
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new HttpError(
        403,
        "blocked",
        "Chess.com refused that request. The game may be private or restricted.",
      );
    }

    lastError = new HttpError(
      502,
      "upstream",
      "Chess.com could not complete that request. Try again in a moment.",
    );
  }

  throw lastError ?? new HttpError(502, "upstream", "Chess.com could not complete that request.");
}

function playerMonthUrl(username, year, month) {
  return `${CHESSCOM_API}/player/${encodeURIComponent(username.toLowerCase())}/games/${year}/${month}`;
}

async function resolveGame(kind, id) {
  return cached(
    `game:${kind}:${id}`,
    async () => {
      let callback = null;
      const kinds = [kind, kind === "live" ? "daily" : "live"];

      for (const candidate of kinds) {
        try {
          const data = await fetchChess(`${CHESSCOM_SITE}/callback/${candidate}/game/${id}`);
          if (data?.game) {
            callback = data;
            break;
          }
        } catch {
          // A game is either live or daily. Try the other kind before giving up.
        }
      }

      if (!callback?.game) {
        throw new HttpError(
          404,
          "not_found",
          "We could not open that game. Check that the link is complete and the game is finished and public.",
        );
      }

      const game = callback.game;
      const headers = game.pgnHeaders || game.pgnheader || {};
      const rawDate = String(headers.Date || headers.UTCDate || "");
      const months = [];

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
        throw new HttpError(
          404,
          "not_found",
          "We could not read the date of that game. Try another game link.",
        );
      }

      const names = [headers.White, headers.Black].filter(Boolean);

      for (const name of names) {
        for (const [year, month] of months) {
          const url = playerMonthUrl(String(name), year, month);
          let archive;
          try {
            archive = await cached(url, () => fetchChess(url));
          } catch (error) {
            if (error instanceof HttpError && error.status === 404) continue;
            throw error;
          }

          const games = Array.isArray(archive?.games) ? archive.games : [];
          const found = games.find(
            (item) =>
              item?.url?.endsWith(`/${id}`) ||
              (game.uuid && item?.uuid === game.uuid),
          );

          if (found?.pgn) return found;
        }
      }

      throw new HttpError(
        404,
        "not_found",
        "We found the game, but its moves are not in the public archive. It may be private or still in progress.",
      );
    },
    CACHE_TTL_MS,
  );
}

function sendJson(res, status, payload) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}

export async function handleApi(req, res, pathname) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    sendJson(res, 405, { error: "method_not_allowed", message: "Only GET requests are allowed." });
    return;
  }

  try {
    const gameMatch = pathname.match(/^\/api\/game\/(live|daily)\/(\d{6,20})$/);
    if (gameMatch) {
      const game = await resolveGame(gameMatch[1], gameMatch[2]);
      sendJson(res, 200, game);
      return;
    }

    const playerMatch = pathname.match(
      /^\/api\/chesscom\/player\/([A-Za-z0-9_-]{2,30})(\/stats|\/games\/archives|\/games\/(\d{4})\/(\d{2}))?$/,
    );
    if (playerMatch) {
      const username = playerMatch[1];
      const suffix = playerMatch[2] || "";
      const monthMatch = playerMatch[3] && playerMatch[4];
      if (monthMatch && (Number(playerMatch[4]) < 1 || Number(playerMatch[4]) > 12)) {
        throw new HttpError(400, "bad_request", "That month is not valid.");
      }

      const pathSuffix = suffix.startsWith("/games/") && monthMatch
        ? `/games/${playerMatch[3]}/${playerMatch[4]}`
        : suffix;
      const url = `${CHESSCOM_API}/player/${encodeURIComponent(username.toLowerCase())}${pathSuffix}`;
      const ttl = pathSuffix === "/games/archives" ? 60 * 1000 : CACHE_TTL_MS;
      const data = await cached(url, () => fetchChess(url), ttl);
      sendJson(res, 200, data);
      return;
    }

    sendJson(res, 404, { error: "not_found", message: "Unknown API route." });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.code, message: error.message });
      return;
    }
    console.error("[api] Unexpected error:", error);
    sendJson(res, 500, {
      error: "server_error",
      message: "Something went wrong on our side. Try again in a moment.",
    });
  }
}

export function apiMiddleware(req, res, next) {
  const rawUrl = req.url || "";
  if (!rawUrl.startsWith("/api/")) {
    next();
    return;
  }
  let pathname;
  try {
    pathname = new URL(rawUrl, "http://localhost").pathname;
  } catch {
    sendJson(res, 400, { error: "bad_request", message: "Bad request." });
    return;
  }
  void handleApi(req, res, pathname);
}
