import { Chess } from "chess.js";
import type { Color, GameData, GameSource, PlayerInfo, RawChessComGame, RawPly } from "../types";
import {
  formatDateLabel,
  formatTimeControl,
  openingNameFromHeaders,
  resultText,
  timeClassLabel,
} from "./format";

interface PgnMeta {
  source: GameSource;
  id: string;
  url?: string;
  timeClassLabel?: string;
  timeControlLabel?: string;
  rated?: boolean;
  event?: string;
  openingName?: string;
  dateLabel?: string;
  fallbackWhite?: { username?: string; rating?: number | null; title?: string };
  fallbackBlack?: { username?: string; rating?: number | null; title?: string };
  ecoUrl?: string;
}

function toNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function playerResult(result: string, color: Color): "win" | "loss" | "draw" | null {
  if (result === "1/2-1/2") return "draw";
  if (result === "1-0") return color === "w" ? "win" : "loss";
  if (result === "0-1") return color === "b" ? "win" : "loss";
  return null;
}

function extractGameId(url: string): string {
  const match = url.match(/\/(\d{6,20})(?:[/?#]|$)/);
  if (match) return match[1];
  const uuid = url.match(/live\/([a-z0-9-]{8,})/i);
  return uuid ? uuid[1] : url;
}

export function parseGameFromPgn(pgn: string, meta: PgnMeta): GameData {
  const chess = new Chess();
  try {
    chess.loadPgn(pgn, { strict: false });
  } catch {
    throw new Error("We found the game, but could not read its moves.");
  }

  const history = chess.history({ verbose: true });
  if (history.length === 0) {
    throw new Error("This game has no moves to review yet.");
  }

  const rawHeaders = chess.header() as Record<string, string | null | undefined>;
  const headers: Record<string, string | null | undefined> = { ...rawHeaders };

  const moves: RawPly[] = history.map((move, index) => ({
    ply: index + 1,
    moveNumber: Math.floor(index / 2) + 1,
    color: move.color as Color,
    san: move.san,
    uci: `${move.from}${move.to}${move.promotion ?? ""}`,
    from: move.from,
    to: move.to,
    piece: move.piece,
    captured: move.captured,
    promotion: move.promotion,
    fenBefore: move.before,
    fenAfter: move.after,
  }));

  const result = headers.Result && headers.Result !== "*" ? headers.Result : "*";

  const startFen = moves[0].fenBefore;
  const dateSource = headers.Date || headers.EndDate || headers.UTCDate;
  const dateLabel = meta.dateLabel || formatDateLabel(dateSource) || "Date unknown";

  let whiteUsername = headers.White || meta.fallbackWhite?.username || "White";
  let blackUsername = headers.Black || meta.fallbackBlack?.username || "Black";

  if (whiteUsername.includes("/")) {
    const parts = whiteUsername.split("/");
    whiteUsername = parts[parts.length - 1].trim();
  }
  if (blackUsername.includes("/")) {
    const parts = blackUsername.split("/");
    blackUsername = parts[parts.length - 1].trim();
  }

  const white: PlayerInfo = {
    username: whiteUsername,
    rating: toNumber(headers.WhiteElo) ?? meta.fallbackWhite?.rating ?? null,
    title: headers.WhiteTitle || meta.fallbackWhite?.title || undefined,
    result: playerResult(result, "w"),
  };

  const black: PlayerInfo = {
    username: blackUsername,
    rating: toNumber(headers.BlackElo) ?? meta.fallbackBlack?.rating ?? null,
    title: headers.BlackTitle || meta.fallbackBlack?.title || undefined,
    result: playerResult(result, "b"),
  };

  const eventFromHeader = headers.Event?.trim();
  const openingName =
    meta.openingName ||
    openingNameFromHeaders(headers, meta.ecoUrl) ||
    "Opening unknown";

  return {
    id: meta.id,
    url: meta.url || "",
    source: meta.source,
    pgn,
    white,
    black,
    result,
    resultLabel: resultText(result),
    dateLabel,
    timeClassLabel: meta.timeClassLabel || "Chess.com",
    timeControlLabel: meta.timeControlLabel || formatTimeControl(headers.TimeControl),
    rated: meta.rated ?? true,
    event: meta.event || (eventFromHeader && eventFromHeader !== "Live Chess" ? eventFromHeader : "Chess.com"),
    eco: headers.ECO || "",
    openingName,
    startFen,
    moves,
  };
}

export function gameFromRaw(raw: RawChessComGame, source: "account" | "link"): GameData {
  if (!raw?.pgn) {
    throw new Error("We found the game, but it has no moves to review.");
  }
  if (raw.rules && raw.rules !== "chess") {
    throw new Error("Only standard chess games are supported. Try a regular chess.com game.");
  }

  return parseGameFromPgn(raw.pgn, {
    source,
    id: extractGameId(raw.url || raw.uuid || "game"),
    url: raw.url || "",
    timeClassLabel: timeClassLabel(raw.time_class),
    timeControlLabel: formatTimeControl(raw.time_control),
    rated: raw.rated ?? true,
    fallbackWhite: {
      username: raw.white?.username,
      rating: raw.white?.rating ?? null,
      title: raw.white?.title,
    },
    fallbackBlack: {
      username: raw.black?.username,
      rating: raw.black?.rating ?? null,
      title: raw.black?.title,
    },
    ecoUrl: raw.eco,
  });
}

export function extractLinkTarget(input: string): { kind: "live" | "daily"; id: string } | null {
  const text = input.trim();
  const urlMatch =
    text.match(/chess\.com\/(?:(?:analysis\/)?game\/)?(live|daily)\/(\d{6,20})/i) ||
    text.match(/chess\.com\/(live|daily)\/(?:game\/)?(\d{6,20})/i);
  if (urlMatch) {
    return { kind: urlMatch[1].toLowerCase() as "live" | "daily", id: urlMatch[2] };
  }
  const plainMatch = text.match(/chess\.com\/(?:analysis\/)?game\/(\d{6,20})(?:[/?#]|$)/i);
  if (plainMatch) {
    return { kind: "live", id: plainMatch[1] };
  }
  const shortMatch = text.match(/^(live|daily)\/(\d{6,20})$/i);
  if (shortMatch) {
    return { kind: shortMatch[1].toLowerCase() as "live" | "daily", id: shortMatch[2] };
  }
  const bareId = text.match(/^(\d{6,20})$/);
  if (bareId) return { kind: "live", id: bareId[1] };
  return null;
}
