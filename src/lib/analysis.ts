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
import {
  clamp,
  expectedPointsForColor,
  expectedPointsWithCurve,
  scoreToWhite,
  winProbabilityForColor,
} from "./format";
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

/**
 * Accuracy calibration fitted against Chess.com Game Review accuracy on test
 * games. Each move scores 100 - A * (1 - exp(-d * expectedPointsLoss)).
 * Big mistakes can push a single move below zero; the side average is clamped
 * to 0-100 at the end. Stronger engines need a slightly flatter curve because
 * their evaluations swing less than a quick engine's.
 */
interface AccuracyCalibration {
  slope: number;
  clampCp: number;
  decay: number;
  scale: number;
}

const BALANCED_ACCURACY: AccuracyCalibration = {
  slope: 0.005,
  clampCp: 600,
  decay: 0.075,
  scale: 172,
};

const ACCURACY_CALIBRATION: Record<EngineId, AccuracyCalibration> = {
  quick: BALANCED_ACCURACY,
  balanced: BALANCED_ACCURACY,
  deep: { slope: 0.0033, clampCp: 800, decay: 0.075, scale: 172 },
};

/** Expected-points-loss bands, in percentage points, matching Chess.com's published labels. */
const GOOD_BAND = 2;
const INACCURACY_BAND = 5;
const MISTAKE_BAND = 10;
const BLUNDER_BAND = 20;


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
  if (score.type !== "mate" && Math.abs(score.value) < 9000) return false;
  const value = color === "w" ? score.value : -score.value;
  return value > 0;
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
  rawMove: Pick<RawPly, "captured" | "promotion">,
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
 * True when the moved rook or queen can be captured for a net material gain
 * of at least two pawns. Used only as a safeguard in already-lost positions,
 * where giving away a major piece can still leave expected points near zero.
 */
function movedMajorPieceHangs(fenAfter: string, rawMove: RawPly, mover: Color): boolean {
  if (rawMove.promotion) return false;
  if (rawMove.piece !== "r" && rawMove.piece !== "q") return false;
  const capturedValue = rawMove.captured ? (PIECE_VALUES[rawMove.captured] ?? 0) : 0;
  try {
    const chess = new Chess(fenAfter);
    const target = chess.get(rawMove.to as Square);
    if (!target || target.color !== mover || (target.type !== "r" && target.type !== "q")) return false;
    for (const capture of chess.moves({ verbose: true })) {
      if (!capture.captured || capture.to !== rawMove.to) continue;
      const gain = seeCapture(
        fenAfter,
        capture.from as Square,
        capture.to as Square,
        capture.promotion as Promotion | undefined,
        0,
      );
      if (gain - capturedValue >= 2) return true;
    }
  } catch {
    return false;
  }
  return false;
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

type ThreatKind = "sacrifice" | "fork" | "mate";

interface ThreatMove {
  uci: string;
  from: string;
  to: string;
  piece: string;
  captured?: string;
  promotion?: string;
}

const THREAT_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 10 };

function isRecaptureMove(moves: RawPly[], index: number): boolean {
  if (index <= 0) return false;
  const current = moves[index];
  const previous = moves[index - 1];
  return Boolean(current.captured && previous.captured && previous.to === current.to);
}

function moveIsRetreat(fenAfter: string, rawMove: ThreatMove, mover: Color): boolean {
  if (rawMove.captured || rawMove.promotion) return false;
  if (rawMove.piece === "p" || rawMove.piece === "n") return false;
  try {
    if (new Chess(fenAfter).inCheck()) return false;
  } catch {
    return false;
  }
  const fromRank = Number(rawMove.from[1]);
  const toRank = Number(rawMove.to[1]);
  const forward = mover === "w" ? 1 : -1;
  return (toRank - fromRank) * forward < 0;
}

/** The moved piece forks two enemy pieces, or the king plus a piece. */
function isForkAfterMove(fenAfter: string, mover: Color, to: string): boolean {
  try {
    const chess = new Chess(fenAfter);
    const piece = chess.get(to as Square);
    if (!piece || piece.color !== mover || piece.type === "k") return false;
    const opponent: Color = mover === "w" ? "b" : "w";
    let piecesAttacked = 0;
    let kingAttacked = false;
    for (const row of chess.board()) {
      for (const victim of row) {
        if (!victim || victim.color !== opponent) continue;
        if (!chess.attackers(victim.square, mover).includes(to as Square)) continue;
        if (victim.type === "k") kingAttacked = true;
        else if ((THREAT_VALUES[victim.type] ?? 0) >= 3) piecesAttacked += 1;
      }
    }
    if (!(piecesAttacked >= 2 || (kingAttacked && piecesAttacked >= 1))) return false;
    // A fork that just hangs the forking piece is not a threat.
    for (const capture of chess.moves({ verbose: true })) {
      if (capture.captured && capture.to === to) {
        const gain = seeCapture(
          fenAfter,
          capture.from as Square,
          capture.to as Square,
          capture.promotion as Promotion | undefined,
          0,
        );
        if (gain > 0) return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** After a quiet move, would the mover have mate in one if the opponent passed? */
function hasMateThreat(fenAfter: string, mover: Color): boolean {
  try {
    const chess = new Chess(fenAfter);
    if (chess.isGameOver() || chess.isCheck()) return false;
    const parts = chess.fen().split(" ");
    parts[1] = mover;
    parts[3] = "-";
    const threat = new Chess(parts.join(" "));
    for (const move of threat.moves({ verbose: true })) {
      threat.move(move);
      const mate = threat.isCheckmate();
      threat.undo();
      if (mate) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function threatKinds(
  fenBefore: string,
  rawMove: ThreatMove,
  mover: Color,
  rating: number | null,
  known?: { fenAfter: string; sacrifice: boolean },
): Set<ThreatKind> {
  const kinds = new Set<ThreatKind>();
  const fenAfter = known?.fenAfter ?? applyUci(fenBefore, rawMove.uci);
  if (!fenAfter) return kinds;
  try {
    if (new Chess(fenAfter).isCheckmate()) return kinds;
  } catch {
    return kinds;
  }
  if (known ? known.sacrifice : detectSacrifice(fenBefore, fenAfter, rawMove, mover, rating)) {
    kinds.add("sacrifice");
  }
  if (isForkAfterMove(fenAfter, mover, rawMove.to)) kinds.add("fork");
  if (hasMateThreat(fenAfter, mover)) kinds.add("mate");
  return kinds;
}

interface TrickyInput {
  fenBefore: string;
  fenAfter: string;
  move: ThreatMove;
  mover: Color;
  rating: number | null;
  bestUci: string | null;
  playedBest: boolean;
  book: boolean;
  isRecapture: boolean;
  isSacrifice: boolean;
  winDrop: number;
  epAfter: number;
}

/**
 * Chess.com's Tricky: a Good move or Inaccuracy that sets a fork or mate
 * threat, while the best move is not that kind of threat. Retreats and simple
 * recaptures do not count. Pure sacrifices are left out because a shallow
 * search cannot reliably separate a real trap from a loose piece.
 */
function isTrickyMove(input: TrickyInput): boolean {
  const {
    fenBefore,
    fenAfter,
    move,
    mover,
    rating,
    bestUci,
    playedBest,
    book,
    isRecapture,
    isSacrifice,
    winDrop,
    epAfter,
  } = input;
  if (playedBest || book || isRecapture) return false;
  if (winDrop <= GOOD_BAND || winDrop > MISTAKE_BAND) return false;
  if (moveIsRetreat(fenAfter, move, mover)) return false;
  const playedThreats = threatKinds(fenBefore, move, mover, rating, {
    fenAfter,
    sacrifice: isSacrifice,
  });
  // Simply hanging a piece while already losing is not a tricky sacrifice.
  if (epAfter < 0.4) playedThreats.delete("sacrifice");
  const concrete = [...playedThreats].filter((kind) => kind === "fork" || kind === "mate");
  if (concrete.length === 0 || !bestUci) return false;

  let bestMove: ThreatMove;
  try {
    const chess = new Chess(fenBefore);
    const played = chess.move(moveObject(bestUci));
    bestMove = {
      uci: bestUci,
      from: played.from,
      to: played.to,
      piece: played.piece,
      captured: played.captured,
      promotion: played.promotion,
    };
  } catch {
    return false;
  }
  const bestThreats = threatKinds(fenBefore, bestMove, mover, rating);
  return concrete.some((kind) => !bestThreats.has(kind));
}

function summarizeSide(moves: MoveAnalysis[], color: Color): SideSummary {
  const own = moves.filter((move) => move.color === color);
  const counts = emptyCounts();
  let accuracySum = 0;

  for (const move of own) {
    counts[move.category] += 1;
    accuracySum += move.accuracyRaw;
  }

  return {
    accuracy: own.length > 0 ? clamp(accuracySum / own.length, 0, 100) : null,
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
  const accuracyCurve = ACCURACY_CALIBRATION[engineId];
  let previousMover: Color | null = null;
  let previousEpLoss = 0;
  let previousCategory: Classification | null = null;

  for (let index = 0; index < game.moves.length; index += 1) {
    const rawMove = game.moves[index];
    const before = finalPositions[index];
    const after = finalPositions[index + 1];
    const mover = rawMove.color;
    const rating = mover === "w" ? game.white.rating : game.black.rating;

    normalizedSans.push(normalizeSan(rawMove.san));
    const book = isBookPosition(normalizedSans);

    const bestUci = before.bestUci ?? rawMove.uci;
    const playedBest = before.bestUci !== null && rawMove.uci === before.bestUci;

    // Rating-aware expected points (0 to 1). The loss is kept on a 0 to 100
    // scale in MoveAnalysis.winDrop so existing report copy stays consistent.
    // The engine's top move always scores 100, which removes search noise.
    const epBefore = expectedPointsForColor(before.scoreWhite, mover, rating);
    const epAfterRaw = expectedPointsForColor(after.scoreWhite, mover, rating);
    const epAfter = playedBest ? epBefore : epAfterRaw;
    const winDrop = playedBest ? 0 : clamp((epBefore - epAfterRaw) * 100, 0, 100);
    const legalCount = legalMoveCount(rawMove.fenBefore);

    // Accuracy uses a fixed curve per engine, not the rating-aware
    // classification curve. Chess.com-style accuracy stays stable even in
    // low-rated games, while move labels are more forgiving there.
    const accuracyEpBefore = expectedPointsWithCurve(
      before.scoreWhite,
      mover,
      accuracyCurve.slope,
      accuracyCurve.clampCp,
    );
    const accuracyEpAfter = expectedPointsWithCurve(
      after.scoreWhite,
      mover,
      accuracyCurve.slope,
      accuracyCurve.clampCp,
    );
    const accuracyLoss = playedBest
      ? 0
      : clamp((accuracyEpBefore - accuracyEpAfter) * 100, 0, 100);
    const accuracyRaw =
      playedBest || (book && winDrop < MISTAKE_BAND) || legalCount <= 1
        ? 100
        : 100 - accuracyCurve.scale * (1 - Math.exp(-accuracyCurve.decay * accuracyLoss));
    const accuracy = clamp(accuracyRaw, 0, 100);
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
    let onlyMoveGap = 0;
    if (before.lines.length >= 2) {
      const secondEp = expectedPointsForColor(before.lines[1].scoreWhite, mover, rating);
      onlyMoveGap = Math.max(0, (epBefore - secondEp) * 100);
    } else if (before.lines.length === 1 && topHasMate) {
      onlyMoveGap = 100;
    }
    // "Already winning" uses the standard win-probability scale, not the
    // flatter low-rating expected-points curve, so the gate stays meaningful.
    const alternativeWin =
      before.lines.length >= 2
        ? winProbabilityForColor(before.lines[1].scoreWhite, mover)
        : winProbabilityForColor(after.scoreWhite, mover);
    const notAlreadyWinning = alternativeWin < 0.9;

    const isSacrifice = detectSacrifice(
      rawMove.fenBefore,
      rawMove.fenAfter,
      rawMove,
      mover,
      rating,
    );
    const isRecapture = isRecaptureMove(game.moves, index);
    const nearBest = playedBest || winDrop <= GOOD_BAND;
    const brilliant = nearBest && isSacrifice && epAfter >= 0.5 && notAlreadyWinning;

    const criticalGap = rating !== null && rating < 1600 ? 10 : 15;
    const great =
      playedBest &&
      !topHasMate &&
      notAlreadyWinning &&
      epBefore < 0.97 &&
      epAfter >= 0.5 &&
      onlyMoveGap >= criticalGap;

    const opponentKnown = index > 0 && previousMover !== null && previousMover !== mover;
    const previousWasError =
      previousCategory === "mistake" || previousCategory === "blunder" || previousCategory === "miss";
    // A Miss is a move that fails to capitalize on the opponent's mistake:
    // the mover had at least an even chance before the move and let it slip
    // to roughly equal or worse. The loss bar is lower than a Mistake's.
    const opponentJustErred = opponentKnown && previousWasError && previousEpLoss >= INACCURACY_BAND;
    const missedWin =
      opponentJustErred && winDrop >= INACCURACY_BAND && epBefore >= 0.5 && epAfter <= 0.6;
    const afterMateForMover = hasMateFor(after.scoreWhite, mover);
    const missedMate =
      before.lines.length > 0 &&
      topHasMate &&
      !playedBest &&
      !afterMateForMover;

    const opponent: Color = mover === "w" ? "b" : "w";
    const allowedMate = hasMateFor(after.scoreWhite, opponent);
    const isBlunder =
      winDrop > BLUNDER_BAND &&
      (allowedMate || lostMaterialInLine(rawMove.fenBefore, rawMove.fenAfter, after.lines[0], mover));
    const isMiss = !isBlunder && (missedWin || missedMate);
    // When a player is already lost, expected points are near zero, so giving
    // away a major piece can still look like an Excellent move. Keep a small
    // material safeguard for a new hanging rook or queen in a lost position.
    const lostMajorPiece =
      !playedBest &&
      !book &&
      !brilliant &&
      !isRecapture &&
      winDrop <= GOOD_BAND &&
      epAfter < 0.5 &&
      movedMajorPieceHangs(rawMove.fenAfter, rawMove, mover);
    const tricky = isTrickyMove({
      fenBefore: rawMove.fenBefore,
      fenAfter: rawMove.fenAfter,
      move: rawMove,
      mover,
      rating,
      bestUci,
      playedBest,
      book,
      isRecapture,
      isSacrifice,
      winDrop,
      epAfter,
    });

    let category: Classification;
    if (book && winDrop < MISTAKE_BAND) {
      category = "book";
    } else if (legalCount <= 1) {
      category = "forced";
    } else if (brilliant) {
      category = "brilliant";
    } else if (great) {
      category = "great";
    } else if (playedBest) {
      category = "best";
    } else if (isBlunder) {
      category = "blunder";
    } else if (isMiss) {
      category = "miss";
    } else if (tricky) {
      category = "tricky";
    } else if (winDrop > MISTAKE_BAND || lostMajorPiece) {
      category = "mistake";
    } else if (winDrop > INACCURACY_BAND) {
      category = "inaccuracy";
    } else if (winDrop > GOOD_BAND) {
      category = "good";
    } else {
      category = "excellent";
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
      accuracyRaw,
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
    previousCategory = category;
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
