import { CLASS_META } from "./classifications";
import { formatEval, formatEvalLong, formatMoveLabel, playerName } from "./format";
import type { Color, EngineScore, GameData, MoveAnalysis, ReviewResult } from "../types";

export interface CoachContext {
  isFocus: boolean;
  displayName: string;
  subject: string;
  subjectLower: string;
  possessive: string;
}

export function coachContext(game: GameData, move: MoveAnalysis, focusColor: Color): CoachContext {
  const isFocus = move.color === focusColor;
  const sideName = move.color === "w" ? "White" : "Black";
  const rawName = move.color === "w" ? game.white.username : game.black.username;
  const pretty = playerName(rawName, sideName);
  const displayName = pretty.length <= 22 ? pretty : sideName;
  return {
    isFocus,
    displayName,
    subject: isFocus ? "You" : displayName,
    subjectLower: isFocus ? "you" : displayName,
    possessive: isFocus ? "your" : `${displayName}’s`,
  };
}

function evalPhrase(score: EngineScore, terminalLabel?: string): string {
  if (terminalLabel === "Checkmate") return "checkmate";
  if (score.type === "mate") {
    const side = score.value > 0 ? "White" : "Black";
    return `a forced mate in ${Math.abs(score.value)} for ${side}`;
  }
  const pawns = Math.abs(score.value) / 100;
  if (pawns < 0.05) return "a level position";
  return `${pawns.toFixed(1)} pawns for ${score.value > 0 ? "White" : "Black"}`;
}

export function coachHeadline(move: MoveAnalysis): string {
  switch (move.category) {
    case "brilliant":
      return "A sound sacrifice.";
    case "great":
      return "The only move that works.";
    case "tricky":
      return "A tricky threat.";
    case "best":
      return "The best move.";
    case "excellent":
      return "Almost the best.";
    case "good":
      return "A reasonable move.";
    case "book":
      return "A book move.";
    case "forced":
      return "The only legal move.";
    case "inaccuracy":
      return "A small slip.";
    case "mistake":
      return "A mistake.";
    case "miss":
      return "A missed win.";
    case "blunder":
      return "A blunder.";
  }
}

export function buildExplanation(
  game: GameData,
  move: MoveAnalysis,
  focusColor: Color,
): string {
  const ctx = coachContext(game, move, focusColor);
  const san = move.san;
  const best = move.bestSan;

  if (move.terminalAfter === "Checkmate" && move.category !== "book") {
    return `Checkmate. ${san} ends the game on the spot.`;
  }
  if (move.terminalAfter === "Stalemate") {
    return `Stalemate. ${san} ends the game in a draw.`;
  }
  if (move.terminalAfter === "Draw" && move.category !== "inaccuracy" && move.category !== "mistake" && move.category !== "blunder" && move.category !== "miss") {
    return `${san} ends the game in a draw.`;
  }

  switch (move.category) {
    case "book":
      return `${san} is a known opening move. The position is still balanced.`;
    case "brilliant":
      return `A sound sacrifice. ${san} gives up material, but the engine still sees ${evalPhrase(move.evalAfter, move.terminalAfter)}. ${move.playedBest ? "It was the best move." : "It was nearly as good as the best move."}`;
    case "great":
      return `${san} was the only move that kept the position together. It holds ${evalPhrase(move.evalAfter, move.terminalAfter)}.`;
    case "tricky":
      return `${san} sets a hard-to-see threat. It is awkward to meet, though ${best} was stronger.`;
    case "best":
      return `The engine’s top choice. ${san} keeps ${evalPhrase(move.evalAfter, move.terminalAfter)}.`;
    case "excellent":
      return `${san} is almost as strong as ${best}, the engine’s first choice. The difference is tiny.`;
    case "good":
      return `${san} is a reasonable move. ${best} was a little sharper.`;
    case "forced":
      return `${san} was the only legal move.`;
    case "inaccuracy":
      return `${san} is playable, but it lets part of the advantage slip. The engine preferred ${best}.`;
    case "mistake":
      return `${san} is a clear error. It drops ${ctx.possessive} win chance by ${Math.round(move.winDrop)} points. ${best} was the move to play.`;
    case "miss":
      return `${ctx.subject} had a winning position, but ${san} lets it slip. ${best} kept the win.`;
    case "blunder":
      return `${san} is a serious error. It drops ${ctx.possessive} win chance by ${Math.round(move.winDrop)} points, from ${formatEval(move.evalBefore)} to ${formatEval(move.evalAfter)} for White. ${best} was the move.`;
  }
}

export function momentNote(move: MoveAnalysis): string {
  switch (move.category) {
    case "brilliant":
      return "Sound sacrifice";
    case "great":
      return "Only move";
    case "miss":
      return "Missed win";
    case "mistake":
      return `Mistake, ${Math.round(move.winDrop)}% lost`;
    case "blunder":
      return `Blunder, ${Math.round(move.winDrop)}% lost`;
    default:
      return CLASS_META[move.category].label;
  }
}

export function arrowColorFor(category: MoveAnalysis["category"]): "good" | "bad" | "neutral" {
  const tone = CLASS_META[category].tone;
  if (tone === "negative") return "bad";
  if (tone === "neutral") return "neutral";
  return "good";
}

export function shouldShowAlternative(move: MoveAnalysis): boolean {
  return (
    move.bestUci !== move.uci &&
    ["good", "excellent", "tricky", "inaccuracy", "mistake", "miss", "blunder"].includes(
      move.category,
    )
  );
}

export function buildCoachNote(
  game: GameData,
  review: ReviewResult,
  focusColor: Color,
): string {
  const summary = review.summaries[focusColor];
  const own = review.moves.filter((move) => move.color === focusColor);
  const sideName = focusColor === "w" ? "White" : "Black";
  const pretty = playerName(focusColor === "w" ? game.white.username : game.black.username, sideName);

  if (own.length === 0) {
    return `${pretty} did not get to move in this game.`;
  }

  const accuracy = summary.accuracy !== null ? summary.accuracy.toFixed(1) : "0.0";
  const counts = summary.counts;
  const costly = own.filter((move) =>
    ["mistake", "miss", "blunder"].includes(move.category),
  );

  if (costly.length === 0) {
    const extra =
      counts.inaccuracy > 0
        ? ` ${counts.inaccuracy === 1 ? "One inaccuracy is" : `${counts.inaccuracy} inaccuracies are`} the only small leak.`
        : " Keep this level of care in the next game.";
    return `Clean game: ${accuracy}% accuracy, with no mistakes, misses, or blunders.${extra}`;
  }

  const chronological = [...costly].sort((a, b) => a.ply - b.ply);
  const first = chronological[0];
  const last = chronological[chronological.length - 1];
  const firstMove = Math.ceil(first.ply / 2);
  const lastMove = Math.ceil(last.ply / 2);
  const span =
    firstMove === lastMove
      ? `around move ${firstMove}`
      : `between moves ${firstMove} and ${lastMove}`;

  const parts: string[] = [];
  if (counts.blunder > 0) parts.push(`${counts.blunder} blunder${counts.blunder === 1 ? "" : "s"}`);
  if (counts.miss > 0) parts.push(`${counts.miss} miss${counts.miss === 1 ? "" : "es"}`);
  if (counts.mistake > 0) parts.push(`${counts.mistake} mistake${counts.mistake === 1 ? "" : "s"}`);

  let tip: string;
  if (counts.blunder > 0) {
    tip = "Before a forcing move, check every capture and check your opponent has.";
  } else if (counts.miss > 0) {
    tip = "When the position is winning, look at checks, captures, and threats first.";
  } else {
    tip = "Slow down when the position gets sharp. Name your opponent’s threat before you pick a move.";
  }

  return `${accuracy}% accuracy. Most of the lost chances came ${span}: ${parts.join(", ")}. ${tip}`;
}

export function evalSummaryForMove(move: MoveAnalysis): string {
  const before = formatEval(move.evalBefore);
  const after = formatEval(move.evalAfter, move.terminalAfter);
  return `${formatMoveLabel(move.ply, move.color, move.san)}: ${before} → ${after} (${formatEvalLong(move.evalAfter, move.terminalAfter)})`;
}
