import type { Color, EngineScore } from "../types";
import { openingFromEcoUrl } from "./openings";

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function scoreToWhite(score: { type: "cp" | "mate"; value: number }, sideToMove: Color): EngineScore {
  return {
    type: score.type,
    value: sideToMove === "w" ? score.value : -score.value,
  };
}

/**
 * Expected-points curve used for move classification. Chess.com does not
 * publish its exact curve. Lower-rated players convert big advantages less
 * reliably, so their curve is flatter and stays less decisive near the ends.
 * The high-rating end is scaled to Stockfish evaluations from Chess.com's
 * reviewed-move data, where the classification bands fit best near 0.0043.
 */
export function expectedPointsSlope(rating?: number | null): number {
  const safeRating = rating === null || rating === undefined ? 1500 : clamp(rating, 400, 2900);
  return clamp(0.0028 + ((safeRating - 400) * 0.0015) / 2500, 0.0028, 0.0043);
}

/** Expected-points clamp for classification. Low-rated games keep more doubt at big evals. */
export function expectedPointsClamp(rating?: number | null): number {
  const safeRating = rating === null || rating === undefined ? 1500 : clamp(rating, 400, 2900);
  return clamp(800 + ((safeRating - 400) * 400) / 2500, 800, 1200);
}

/** Expected points for the given color with an explicit logistic curve. */
export function expectedPointsWithCurve(
  score: EngineScore,
  color: Color,
  slope: number,
  clampCp = 1200,
): number {
  const value = color === "w" ? score.value : -score.value;
  if (score.type === "mate" || Math.abs(value) >= 9000) return value > 0 ? 1 : 0;
  const cp = clamp(value, -clampCp, clampCp);
  return 1 / (1 + Math.exp(-slope * cp));
}

/** Expected points for the given color, from 0 to 1, adjusted for player rating. */
export function expectedPointsForColor(
  score: EngineScore,
  color: Color,
  rating?: number | null,
): number {
  return expectedPointsWithCurve(
    score,
    color,
    expectedPointsSlope(rating),
    expectedPointsClamp(rating),
  );
}

/** Probability that White wins, from 0 to 1. Used for the evaluation bar. */
export function winProbabilityWhite(score: EngineScore): number {
  if (score.type === "mate") return score.value > 0 ? 1 : 0;
  const cp = clamp(score.value, -1200, 1200);
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

/** Probability that the given color wins, from 0 to 1. */
export function winProbabilityForColor(score: EngineScore, color: Color): number {
  const white = winProbabilityWhite(score);
  return color === "w" ? white : 1 - white;
}

export function formatEval(score: EngineScore, terminalLabel?: string): string {
  if (terminalLabel === "Checkmate") return "#";
  if (score.type === "mate") {
    const n = Math.abs(score.value);
    if (n === 0) return score.value >= 0 ? "#" : "−#";
    return `${score.value > 0 ? "" : "−"}M${n}`;
  }
  if (Math.abs(score.value) >= 9000) return score.value > 0 ? "#" : "−#";
  const pawns = score.value / 100;
  if (Math.abs(pawns) < 0.05) return "0.0";
  const fixed = Math.abs(pawns).toFixed(1);
  return `${pawns > 0 ? "+" : "−"}${fixed}`;
}

export function formatEvalLong(score: EngineScore, terminalLabel?: string): string {
  if (terminalLabel === "Checkmate") return "checkmate";
  if (score.type === "mate") {
    const side = score.value > 0 ? "White" : "Black";
    return `${side} mates in ${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  if (Math.abs(pawns) < 0.05) return "level";
  return `${pawns > 0 ? "White" : "Black"} ${pawns > 0 ? "+" : "−"}${Math.abs(pawns).toFixed(1)}`;
}

export function formatMoveLabel(ply: number, color: Color, san: string): string {
  const moveNumber = Math.ceil(ply / 2);
  return `${moveNumber}${color === "w" ? "." : "…"} ${san}`;
}

/** Format SAN moves into a numbered line, starting from the given 1-based ply. */
export function formatSanLine(sanMoves: string[], firstPly: number, maxMoves = 6): string {
  const tokens: string[] = [];
  let ply = firstPly;
  for (const san of sanMoves.slice(0, maxMoves)) {
    if (ply % 2 === 1) {
      tokens.push(`${Math.ceil(ply / 2)}. ${san}`);
    } else if (tokens.length === 0) {
      tokens.push(`${Math.ceil(ply / 2)}… ${san}`);
    } else {
      tokens[tokens.length - 1] += ` ${san}`;
    }
    ply += 1;
  }
  return tokens.join(" ");
}

export function formatDateLabel(input?: string | number | null): string {
  if (input === null || input === undefined || input === "") return "Date unknown";
  if (typeof input === "number") {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(input * 1000));
  }
  const text = String(input).trim();
  if (/^\d{4}$/.test(text)) return text;
  const full = text.match(/^(\d{4})\.(\d{2})\.(\d{2})/);
  if (full) {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(Number(full[1]), Number(full[2]) - 1, Number(full[3]))));
  }
  const partial = text.match(/^(\d{4})\.(\d{2})/);
  if (partial) {
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(Date.UTC(Number(partial[1]), Number(partial[2]) - 1, 1)));
  }
  return text;
}

export function formatTimeControl(raw?: string | null): string {
  if (!raw) return "—";
  const text = String(raw).trim();
  if (!text) return "—";
  if (text.includes("/")) return "Daily";
  const match = text.match(/^(\d+)(?:\+(\d+))?$/);
  if (!match) return text;
  const base = Number(match[1]);
  const increment = Number(match[2] || 0);
  if (base >= 86_400) return "Daily";
  const minutes = base / 60;
  const minuteLabel = Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1);
  if (increment > 0) return `${minuteLabel}+${increment}`;
  return `${minuteLabel} min`;
}

export function timeClassLabel(raw?: string | null): string {
  switch ((raw || "").toLowerCase()) {
    case "bullet":
      return "Bullet";
    case "blitz":
      return "Blitz";
    case "rapid":
      return "Rapid";
    case "daily":
      return "Daily";
    case "classical":
      return "Classical";
    default:
      return "Chess.com";
  }
}

export function openingNameFromHeaders(headers: Record<string, string | null | undefined>, fallbackUrl?: string): string {
  const opening = headers.Opening?.trim();
  if (opening) return opening;
  const ecoUrl = headers.ECOUrl || fallbackUrl || "";
  if (ecoUrl.includes("/openings/")) {
    const fromUrl = openingFromEcoUrl(ecoUrl);
    if (fromUrl) return fromUrl;
  }
  const eco = headers.ECO?.trim();
  if (eco) return `ECO ${eco}`;
  return "Opening unknown";
}

export function resultText(result: string): string {
  if (result === "1-0") return "White wins";
  if (result === "0-1") return "Black wins";
  if (result === "1/2-1/2") return "Draw";
  return "Game";
}

export function pieceName(piece?: string): string {
  switch ((piece || "").toLowerCase()) {
    case "p":
      return "pawn";
    case "n":
      return "knight";
    case "b":
      return "bishop";
    case "r":
      return "rook";
    case "q":
      return "queen";
    case "k":
      return "king";
    default:
      return "piece";
  }
}

export function playerName(username: string | undefined, fallback: string): string {
  const name = (username || "").trim();
  if (!name) return fallback;
  return name.charAt(0).toUpperCase() + name.slice(1);
}
