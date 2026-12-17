import { Chess, type Square } from "chess.js";
import type {
  Classification,
  Color,
  EngineId,
  EngineLine,
  EngineScore,
  GameData,
  MoveAnalysis,
  PositionAnalysis,
  RawPly,
  ReviewResult,
  SideSummary,
  TopLine,
} from "../types";
import { emptyCounts } from "./classifications";
import { EngineDisposedError, type EnginePool } from "./engine";
import { getEngineOption } from "./engines";
import { clamp, expectedPointsForColor, scoreToWhite } from "./format";
import { isBookPosition, normalizeSan } from "./openings";

export class AnalysisCancelledError extends Error {
  constructor() {
    super("Analysis cancelled");
    this.name = "AnalysisCancelledError";
  }
}

export interface AnalysisProgress {
  completed: number;
  total: number;
  positionIndex: number;
  depth: number;
}

export interface AnalyzeGameOptions {
  engine: EnginePool;
  engineId: EngineId;
  onProgress?: (progress: AnalysisProgress) => void;
  isCancelled?: () => boolean;
}

type Promotion = "q" | "r" | "b" | "n";

const PIECE_VALUES: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

function moveObject(uci: string): { from: Square; to: Square; promotion?: Promotion } {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: (uci.length > 4 ? uci[4] : undefined) as Promotion | undefined,
  };
}

function applyUci(fen: string, uci: string): string | null {
  try {
    const chess = new Chess(fen);
    chess.move(moveObject(uci));
    return chess.fen();
  } catch {
    return null;
  }
}

function uciToSan(fen: string, uci: string): string {
  if (!uci || uci.length < 4) return uci;
  try {
    const chess = new Chess(fen);
    const move = chess.move(moveObject(uci));
    return move.san;
  } catch {
    return uci;
  }
}

function uciLineToSan(fen: string, uciMoves: string[], maxMoves = 10): string[] {
  const out: string[] = [];
  try {
    const chess = new Chess(fen);
    for (const uci of uciMoves.slice(0, maxMoves)) {
      if (!uci || uci.length < 4) break;
      try {
        const move = chess.move(moveObject(uci));
        out.push(move.san);
      } catch {
        break;
      }
    }
  } catch {
    return out;
  }
  return out;
}

function materialForColor(fen: string, color: Color): number {
  let total = 0;
  try {
    const chess = new Chess(fen);
    for (const row of chess.board()) {
      for (const piece of row) {
        if (piece && piece.color === color) {
          total += PIECE_VALUES[piece.type] ?? 0;
        }
      }
    }
  } catch {
    return 0;
  }
  return total;
}

function legalMoveCount(fen: string): number {
  try {
    return new Chess(fen).moves().length;
  } catch {
    return 0;
  }
}

function hasMateFor(score: EngineScore, color: Color): boolean {
  if (score.type !== "mate") return false;
  return color === "w" ? score.value > 0 : score.value < 0;
}

function terminalInfo(chess: Chess): { label: string; scoreWhite: EngineScore } | null {
  if (chess.isCheckmate()) {
    const whiteWon = chess.turn() === "b";
    return {
      label: "Checkmate",
      scoreWhite: { type: "cp", value: whiteWon ? 10_000 : -10_000 },
    };
  }
  if (chess.isStalemate()) {
    return { label: "Stalemate", scoreWhite: { type: "cp", value: 0 } };
  }
  if (chess.isInsufficientMaterial() || chess.isDraw()) {
    return { label: "Draw", scoreWhite: { type: "cp", value: 0 } };
  }
  return null;
}

/**
 * Static exchange evaluation for one capture. Returns the net material the
 * capturing side wins after both sides take back on the target square.
 */
function seeCapture(
  fen: string,
  from: Square,
  to: Square,
  promotion: Promotion | undefined,
  depth: number,
): number {
  if (depth > 8) return 0;
  try {
    const chess = new Chess(fen);
    let move;
    try {
      move = chess.move({ from, to, promotion });
    } catch {
      return 0;
    }
    const victimValue = move.captured ? (PIECE_VALUES[move.captured] ?? 0) : 0;
    let bestReply = 0;
    const recaptures = chess
      .moves({ verbose: true })
      .filter((candidate) => candidate.to === to && Boolean(candidate.captured));
    for (const recapture of recaptures) {
      const gain = seeCapture(
        chess.fen(),
        recapture.from,
        recapture.to,
        recapture.promotion as Promotion | undefined,
        depth + 1,
      );
      if (gain > bestReply) bestReply = gain;
    }
    return victimValue - bestReply;
  } catch {
    return 0;
  }
}

/**
 * Looks for a piece sacrifice in the position after the move: a non-pawn
 * piece that the opponent can win with a capture sequence, judged by static
 * exchange evaluation and net of what the move just captured. The sacrifice
 * is only accepted later when the move is best or nearly best and the position
 * after it is still good.
 *
 * Lower-rated players get a more generous threshold, matching chess.com's
 * stated approach. Promotions and forced replies to check are never counted.
 */
function detectSacrifice(
  fenBefore: string,
  fenAfter: string,
  rawMove: RawPly,
  mover: Color,
  rating: number | null,
): boolean {
  if (rawMove.promotion) return false;
  try {
    const chess = new Chess(fenBefore);
    if (chess.turn() === mover && chess.inCheck()) return false;
  } catch {
    return false;
  }

  const capturedValue = rawMove.captured ? (PIECE_VALUES[rawMove.captured] ?? 0) : 0;
  const lenient = (rating ?? 1500) < 1600;
  const minOffer = lenient ? 1 : 2;

  let pieceGain = 0;
  try {
    const chess = new Chess(fenAfter);
    for (const capture of chess.moves({ verbose: true })) {
      if (!capture.captured) continue;
      const target = chess.get(capture.to);
      if (!target || target.color !== mover) continue;
      if (target.type === "p" || target.type === "k") continue;
      const gain = seeCapture(
        fenAfter,
        capture.from,
        capture.to,
        capture.promotion as Promotion | undefined,
        0,
      );
      if (gain > pieceGain) pieceGain = gain;
    }
  } catch {
    pieceGain = 0;
  }
  return pieceGain > 0 && pieceGain - capturedValue >= minOffer;
}

/**
 * Follows the engine's best line after a move and reports whether the mover
 * ends up materially down compared with the position before the move.
 */
function lostMaterialInLine(
  fenBefore: string,
  fenAfter: string,
  line: EngineLine | undefined,
  mover: Color,
): boolean {
  if (!line || line.uciMoves.length === 0) return false;
  const startMaterial = materialForColor(fenBefore, mover);
  let minimum = startMaterial;
  try {
    const chess = new Chess(fenAfter);
    for (const uci of line.uciMoves.slice(0, 12)) {
      try {
        chess.move(moveObject(uci));
      } catch {
        break;
      }
      const material = materialForColor(chess.fen(), mover);
      if (material < minimum) minimum = material;
    }
  } catch {
    return false;
  }
  return startMaterial - minimum >= 1;
}

function summarizeSide(moves: MoveAnalysis[], color: Color): SideSummary {
  const own = moves.filter((move) => move.color === color);
  const counts = emptyCounts();
  let reciprocalSum = 0;

  for (const move of own) {
    counts[move.category] += 1;
    // Harmonic mean with a floor of 20 keeps one blunder from being ignored,
    // without letting a single move erase a whole good game.
    reciprocalSum += 1 / Math.max(move.accuracy, 20);
  }

  return {
    accuracy: own.length > 0 ? own.length / reciprocalSum : null,
    counts,
    moveCount: own.length,
  };
}

export async function analyzeGame(
  game: GameData,
  options: AnalyzeGameOptions,
): Promise<ReviewResult> {
  const { engine, engineId, onProgress, isCancelled } = options;
  const engineOption = getEngineOption(engineId);
  const depth = engineOption.depth;
  const totalPositions = game.moves.length + 1;
  const positions = new Array<PositionAnalysis | undefined>(totalPositions);
  const completedPositions = new Array<boolean>(totalPositions).fill(false);
  let completedCount = 0;

  if (isCancelled?.()) throw new AnalysisCancelledError();

  const inputs: Array<{
    index: number;
    fen: string;
    sideToMove: Color;
    terminal: { label: string; scoreWhite: EngineScore } | null;
  }> = [];
  for (let index = 0; index < totalPositions; index += 1) {
    const fen = index === 0 ? game.startFen : game.moves[index - 1].fenAfter;
    try {
      const chess = new Chess(fen);
      inputs.push({
        index,
        fen,
        sideToMove: chess.turn() as Color,
        terminal: terminalInfo(chess),
      });
    } catch {
      throw new Error("One of the positions in this game could not be read.");
    }
  }

  function markDone(index: number, reportedDepth: number): void {
    if (completedPositions[index]) return;
    completedPositions[index] = true;
    completedCount += 1;
    // Keep the board scan moving in game order even when positions finish out of order.
    let contiguous = 0;
    while (contiguous < totalPositions && completedPositions[contiguous]) contiguous += 1;
    onProgress?.({
      completed: completedCount,
      total: totalPositions,
      positionIndex: Math.min(contiguous, totalPositions - 1),
      depth: reportedDepth,
    });
  }

  onProgress?.({
    completed: 0,
    total: totalPositions,
    positionIndex: 0,
    depth,
  });

  const tasks = inputs.map(({ index, fen, sideToMove, terminal }) => {
    if (terminal) {
      positions[index] = {
        index,
        fen,
        sideToMove,
        scoreWhite: terminal.scoreWhite,
        bestUci: null,
        lines: [],
        depth: 0,
        terminal: true,
        terminalLabel: terminal.label,
      };
      markDone(index, depth);
      return Promise.resolve();
    }

    return engine.evaluate(fen, depth).then((raw) => {
      if (isCancelled?.()) throw new AnalysisCancelledError();

      const lines: EngineLine[] = raw.lines
        .map((line) => ({
          multipv: line.multipv,
          uciMoves: line.pvUci,
          sanMoves: uciLineToSan(fen, line.pvUci),
          scoreWhite: scoreToWhite({ type: line.type, value: line.value }, sideToMove),
        }))
        .filter((line) => line.uciMoves.length > 0)
        .sort((a, b) => a.multipv - b.multipv);

      let bestUci: string | null = raw.bestUci ?? lines[0]?.uciMoves[0] ?? null;

      if (lines.length === 0 && bestUci) {
        const sanMoves = uciLineToSan(fen, [bestUci]);
        if (sanMoves.length > 0) {
          lines.push({
            multipv: 1,
            uciMoves: [bestUci],
            sanMoves,
            scoreWhite: { type: "cp", value: 0 },
          });
        } else {
          bestUci = null;
        }
      }

      const position: PositionAnalysis = {
        index,
        fen,
        sideToMove,
        scoreWhite: lines[0]?.scoreWhite ?? { type: "cp", value: 0 },
        bestUci,
        lines,
        depth: raw.depth,
        terminal: false,
      };
      positions[index] = position;
      markDone(index, position.depth || depth);
    });
  });

  try {
    await Promise.all(tasks);
  } catch (reason) {
    engine.dispose();
    if (isCancelled?.() || reason instanceof EngineDisposedError) {
      throw new AnalysisCancelledError();
    }
    throw reason;
  }
  if (isCancelled?.()) throw new AnalysisCancelledError();

  const finalPositions = positions as PositionAnalysis[];

  const moves: MoveAnalysis[] = [];
  const normalizedSans: string[] = [];
  let previousMover: Color | null = null;
  let previousEpLoss = 0;

  for (let index = 0; index < game.moves.length; index += 1) {
    const rawMove = game.moves[index];
    const before = finalPositions[index];
    const after = finalPositions[index + 1];
    const mover = rawMove.color;
    const rating = mover === "w" ? game.white.rating : game.black.rating;

    normalizedSans.push(normalizeSan(rawMove.san));
    const book = isBookPosition(normalizedSans);

    // Rating-aware expected points (0 to 1). The loss is kept on a 0 to 100
    // scale in MoveAnalysis.winDrop so existing report copy stays consistent.
    const epBefore = expectedPointsForColor(before.scoreWhite, mover, rating);
    const epAfter = expectedPointsForColor(after.scoreWhite, mover, rating);
    const winDrop = clamp((epBefore - epAfter) * 100, 0, 100);
    const accuracy = clamp(
      103.1668 * Math.exp(-0.04354 * winDrop) - 3.1669,
      0,
      100,
    );

    const bestUci = before.bestUci ?? rawMove.uci;
    const playedBest = before.bestUci !== null && rawMove.uci === before.bestUci;
    const engineBestLine = before.lines[0];
    const bestLineSan =
      engineBestLine && engineBestLine.sanMoves.length > 0
        ? engineBestLine.sanMoves.slice(0, 8)
        : [uciToSan(rawMove.fenBefore, bestUci)];
    const bestSan = bestLineSan[0] ?? rawMove.san;
    const bestFen = applyUci(rawMove.fenBefore, bestUci) ?? rawMove.fenAfter;

    const topLines: TopLine[] = before.lines.slice(0, 3).map((line) => ({
      uci: line.uciMoves[0] ?? "",
      san: line.sanMoves[0] ?? uciToSan(rawMove.fenBefore, line.uciMoves[0] ?? ""),
      lineSan: line.sanMoves.slice(0, 8),
      scoreWhite: line.scoreWhite,
      winPctForMover: expectedPointsForColor(line.scoreWhite, mover, rating) * 100,
    }));

    const topHasMate = before.lines.length > 0 && hasMateFor(before.scoreWhite, mover);
    let secondEp = 0;
    let onlyMoveGap = 0;
    if (before.lines.length >= 2) {
      secondEp = expectedPointsForColor(before.lines[1].scoreWhite, mover, rating);
      onlyMoveGap = Math.max(0, (epBefore - secondEp) * 100);
    } else if (before.lines.length === 1 && topHasMate) {
      secondEp = 0;
      onlyMoveGap = 100;
    }
    // With no second line, the position after the move is the fallback.
    const alternativeEp = before.lines.length >= 2 ? secondEp : epAfter;
    const notAlreadyWinning = alternativeEp < 0.9;

    const legalCount = legalMoveCount(rawMove.fenBefore);
    const isSacrifice = detectSacrifice(
      rawMove.fenBefore,
      rawMove.fenAfter,
      rawMove,
      mover,
      rating,
    );
    const nearBest = playedBest || winDrop <= 2.5;
    const brilliant = nearBest && isSacrifice && epAfter >= 0.5 && notAlreadyWinning;

    const criticalGap = rating !== null && rating < 1600 ? 10 : 15;
    const flipsOutcome =
      (secondEp < 0.5 && epBefore >= 0.5) || (secondEp < 0.65 && epBefore >= 0.7);
    const great =
      nearBest &&
      winDrop <= 2 &&
      notAlreadyWinning &&
      epBefore < 0.97 &&
      (onlyMoveGap >= criticalGap || flipsOutcome);

    const opponentKnown = index > 0 && previousMover !== null && previousMover !== mover;
    const opponentJustErred = opponentKnown && previousEpLoss >= 10;
    const missedWin =
      opponentJustErred && epBefore >= 0.72 && winDrop >= 10 && epAfter <= 0.6;
    const hadForcedMate = before.lines.length > 0 && topHasMate && epBefore > 0.999;
    const missedMate = hadForcedMate && epAfter <= 0.999 && !playedBest && winDrop >= 2;

    const opponent: Color = mover === "w" ? "b" : "w";
    const allowedMate = hasMateFor(after.scoreWhite, opponent);
    const isBlunder =
      winDrop >= 20 &&
      (allowedMate || lostMaterialInLine(rawMove.fenBefore, rawMove.fenAfter, after.lines[0], mover));
    const isMiss = !isBlunder && (missedWin || missedMate);

    let category: Classification;
    if (book && winDrop < 10) {
      category = "book";
    } else if (legalCount <= 1) {
      category = "forced";
    } else if (brilliant) {
      category = "brilliant";
    } else if (great) {
      category = "great";
    } else if (playedBest || winDrop <= 0.2) {
      category = "best";
    } else if (isBlunder) {
      category = "blunder";
    } else if (isMiss) {
      category = "miss";
    } else if (winDrop >= 10) {
      category = "mistake";
    } else if (winDrop >= 5) {
      category = "inaccuracy";
    } else if (winDrop <= 2) {
      category = "excellent";
    } else {
      category = "good";
    }

    moves.push({
      ply: rawMove.ply,
      moveNumber: rawMove.moveNumber,
      color: rawMove.color,
      san: rawMove.san,
      uci: rawMove.uci,
      from: rawMove.from,
      to: rawMove.to,
      piece: rawMove.piece,
      captured: rawMove.captured,
      promotion: rawMove.promotion,
      fenBefore: rawMove.fenBefore,
      fenAfter: rawMove.fenAfter,
      category,
      winDrop,
      accuracy,
      evalBefore: before.scoreWhite,
      evalAfter: after.scoreWhite,
      bestUci,
      bestSan,
      bestFen,
      bestLineSan,
      playedBest,
      topLines,
      isSacrifice,
      book,
      terminalAfter: after.terminalLabel,
    });

    previousMover = mover;
    previousEpLoss = winDrop;
  }

  return {
    engineId: engineOption.id,
    engineLabel: engineOption.engineLabel,
    depth,
    positions: finalPositions,
    moves,
    summaries: {
      w: summarizeSide(moves, "w"),
      b: summarizeSide(moves, "b"),
    },
    openingName: game.openingName,
  };
}
