import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpDown,
  BookOpen,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Circle,
  Clock3,
  Lightbulb,
  LoaderCircle,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import {
  AnalysisCancelledError,
  analyzeGame,
  type AnalysisProgress,
} from "../lib/analysis";
import { arrowColorFor } from "../lib/coach";
import { getEngine } from "../lib/engine";
import {
  ENGINE_OPTIONS,
  getEngineOption,
  loadEngineId,
  saveEngineId,
} from "../lib/engines";
import { formatMoveLabel, playerName } from "../lib/format";
import type { Color, EngineId, GameData, ReviewResult } from "../types";
import { AppHeader } from "./AppHeader";
import { Board, type BoardArrow } from "./Board";
import { CoachPanel } from "./CoachPanel";
import { EvalBar } from "./EvalBar";
import { GameReport } from "./GameReport";
import { MoveList } from "./MoveList";

interface ReviewViewProps {
  game: GameData;
  initialFocus: Color;
  backLabel: string;
  onBack: () => void;
  onHome: () => void;
}

function formatResultChip(result: string): string {
  if (result === "1/2-1/2") return "½–½";
  return result.replace("-", "–");
}

function PlayerStrip({
  color,
  game,
  focusColor,
}: {
  color: Color;
  game: GameData;
  focusColor: Color;
}) {
  const player = color === "w" ? game.white : game.black;
  const isYou = color === focusColor;
  return (
    <div className={`board-player ${isYou ? "is-you" : ""}`}>
      <span className={`side-token side-token--${color}`} aria-hidden="true">
        {color === "w" ? "W" : "B"}
      </span>
      <span className="board-player__name">
        {player.title ? <em className="title-tag">{player.title}</em> : null}
        {playerName(player.username, color === "w" ? "White" : "Black")}
      </span>
      {isYou ? <span className="you-tag">You</span> : null}
      <span className="board-player__spacer" />
      {player.rating ? <span className="board-player__rating">{player.rating}</span> : null}
    </div>
  );
}

export function ReviewView({
  game,
  initialFocus,
  backLabel,
  onBack,
  onHome,
}: ReviewViewProps) {
  const total = game.moves.length;
  const totalPositions = total + 1;

  const [focusColor, setFocusColor] = useState<Color>(initialFocus);
  const [orientation, setOrientation] = useState<Color>(initialFocus);
  const [ply, setPly] = useState(0);
  const [result, setResult] = useState<ReviewResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [engineId, setEngineId] = useState<EngineId>(() => loadEngineId());
  const engineOption = getEngineOption(engineId);
  const [progress, setProgress] = useState<AnalysisProgress>({
    completed: 0,
    total: totalPositions,
    positionIndex: 0,
    depth: engineOption.depth,
  });
  const layoutRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const engine = getEngine(engineId);
    setResult(null);
    setError(null);
    setProgress({
      completed: 0,
      total: totalPositions,
      positionIndex: 0,
      depth: engineOption.depth,
    });

    analyzeGame(game, {
      engine,
      engineId,
      isCancelled: () => cancelled,
      onProgress: (next) => {
        if (!cancelled) setProgress(next);
      },
    })
      .then((review) => {
        if (cancelled) return;
        setResult(review);
        setPly(0);
      })
      .catch((reason: unknown) => {
        if (cancelled || reason instanceof AnalysisCancelledError) return;
        console.error("Analysis failed:", reason);
        setError(
          reason instanceof Error
            ? reason.message
            : "The engine could not finish this review. Please try again.",
        );
      });

    return () => {
      cancelled = true;
      engine.dispose();
    };
  }, [game, attempt, totalPositions, engineId, engineOption.depth]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (!result) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        setPly((current) => Math.max(0, current - 1));
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        setPly((current) => Math.min(total, current + 1));
      } else if (event.key === "Home") {
        event.preventDefault();
        setPly(0);
      } else if (event.key === "End") {
        event.preventDefault();
        setPly(total);
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [result, total]);

  const safePly = Math.max(0, Math.min(total, ply));
  const position = result ? result.positions[safePly] : null;
  const move = result && safePly > 0 ? result.moves[safePly - 1] : null;

  const scanIndex = Math.min(progress.positionIndex, total);
  const scanFen =
    scanIndex === 0
      ? game.startFen
      : game.moves[Math.min(scanIndex - 1, total - 1)]?.fenAfter ?? game.startFen;
  const displayFen = position ? position.fen : scanFen;

  const displayLastMove = move ? { from: move.from, to: move.to } : null;
  const displayArrows: BoardArrow[] = move
    ? [{ from: move.from, to: move.to, color: arrowColorFor(move.category) }]
    : [];

  const topColor: Color = orientation === "w" ? "b" : "w";
  const bottomColor: Color = orientation;

  const whiteName = playerName(game.white.username, "White");
  const blackName = playerName(game.black.username, "Black");

  function changeFocus(color: Color) {
    setFocusColor(color);
    setOrientation(color);
  }

  function jumpToPly(target: number) {
    setPly(Math.max(0, Math.min(total, target)));
    requestAnimationFrame(() => {
      layoutRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  function changeEngine(next: EngineId) {
    if (next === engineId) return;
    saveEngineId(next);
    setResult(null);
    setError(null);
    setPly(0);
    setEngineId(next);
  }

  const pct = Math.round((progress.completed / Math.max(1, progress.total)) * 100);
  const currentNumber = Math.min(progress.total, progress.positionIndex + 1);
  const busy = !result && !error;

  return (
    <div className="app-shell">
      <AppHeader onHome={onHome}>
        <button type="button" className="ghost-btn" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          {backLabel}
        </button>
      </AppHeader>

      <main className="review-page">
        <div className="sr-only" role="status" aria-live="polite">
          {error
            ? "The review could not finish."
            : result
              ? "Review ready."
              : "Stockfish is loading."}
        </div>
        <section className="game-masthead">
          <div className="game-masthead__main">
            <h1>
              <span>{whiteName}</span> <span className="game-masthead__vs">vs</span>{" "}
              <span>{blackName}</span>
            </h1>
            <div className="game-meta">
              <span className="result-chip">{formatResultChip(game.result)}</span>
              <span>
                <CalendarDays size={14} aria-hidden="true" />
                {game.dateLabel}
              </span>
              <span>
                <Clock3 size={14} aria-hidden="true" />
                {game.timeClassLabel}, {game.timeControlLabel}
              </span>
              <span>
                <BookOpen size={14} aria-hidden="true" />
                {game.openingName}
              </span>
              <span>
                {game.source === "demo" ? "Classic game" : game.rated ? "Rated" : "Casual"}
              </span>
            </div>
          </div>

          <div className="masthead-controls">
            <div className="study-control">
              <span className="study-control__label">Review as</span>
              <div className="segmented" role="group" aria-label="Study as which side">
                <button
                  type="button"
                  className={focusColor === "w" ? "is-active" : ""}
                  aria-pressed={focusColor === "w"}
                  onClick={() => changeFocus("w")}
                >
                  White <small>{whiteName}</small>
                </button>
                <button
                  type="button"
                  className={focusColor === "b" ? "is-active" : ""}
                  aria-pressed={focusColor === "b"}
                  onClick={() => changeFocus("b")}
                >
                  Black <small>{blackName}</small>
                </button>
              </div>
            </div>
            <div className="study-control">
              <span className="study-control__label">Engine</span>
              <div className="segmented segmented--engine" role="group" aria-label="Analysis engine">
                {ENGINE_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={engineId === option.id ? "is-active" : ""}
                    aria-pressed={engineId === option.id}
                    onClick={() => changeEngine(option.id)}
                    title={`${option.engineLabel}, depth ${option.depth}, ${option.sizeLabel}`}
                  >
                    {option.name} <small>{option.sizeLabel}</small>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        <div className="review-layout" ref={layoutRef}>
          <section className="board-column" aria-label="Game board and controls">
            <PlayerStrip color={topColor} game={game} focusColor={focusColor} />

            <div className="board-stage">
              <EvalBar
                score={position?.scoreWhite}
                terminalLabel={position?.terminalLabel}
                orientation={orientation}
                pending={!position}
              />
              <div className={`board-frame ${busy ? "board-frame--scanning" : ""}`}>
                <Board
                  fen={displayFen}
                  orientation={orientation}
                  lastMove={displayLastMove}
                  arrows={result ? displayArrows : []}
                  animate={result !== null}
                />
              </div>
            </div>

            <PlayerStrip color={bottomColor} game={game} focusColor={focusColor} />

            <div className="board-controls">
              <div className="board-controls__nav">
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setPly(0)}
                  disabled={!result || safePly === 0}
                  aria-label="Starting position"
                  title="Starting position (Home)"
                >
                  <ChevronsLeft size={19} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setPly((current) => Math.max(0, current - 1))}
                  disabled={!result || safePly === 0}
                  aria-label="Previous move"
                  title="Previous move (←)"
                >
                  <ChevronLeft size={19} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setPly((current) => Math.min(total, current + 1))}
                  disabled={!result || safePly >= total}
                  aria-label="Next move"
                  title="Next move (→)"
                >
                  <ChevronRight size={19} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setPly(total)}
                  disabled={!result || safePly >= total}
                  aria-label="Final position"
                  title="Final position (End)"
                >
                  <ChevronsRight size={19} />
                </button>
              </div>

              <div className="board-controls__status">
                {!result ? (
                  "Scanning…"
                ) : move ? (
                  <>
                    <strong>{formatMoveLabel(move.ply, move.color, move.san)}</strong>
                    <span>
                      Move {move.moveNumber} of {Math.ceil(total / 2)}
                    </span>
                  </>
                ) : (
                  <>
                    <strong>Starting position</strong>
                    <span>{total} moves to review</span>
                  </>
                )}
              </div>

              <button
                type="button"
                className="flip-btn"
                onClick={() => setOrientation((current) => (current === "w" ? "b" : "w"))}
                aria-label="Flip board"
                title="Flip board"
              >
                <ArrowUpDown size={16} aria-hidden="true" />
                <span>Flip</span>
              </button>
            </div>

            <p className="board-hint">
              Step with <kbd>←</kbd> <kbd>→</kbd>, or jump with <kbd>Home</kbd> <kbd>End</kbd>
            </p>
          </section>

          <aside className="analysis-column">
            {error ? (
              <article className="coach-card coach-card--error" role="alert">
                <div className="scan-top">
                  <span className="scan-kicker scan-kicker--error">
                    <TriangleAlert size={15} aria-hidden="true" />
                    Review stopped
                  </span>
                </div>
                <h2 className="coach-title">The review could not finish.</h2>
                <p className="coach-text">{error}</p>
                <div className="error-actions">
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={() => {
                      setError(null);
                      setAttempt((value) => value + 1);
                    }}
                  >
                    <RefreshCw size={16} aria-hidden="true" />
                    Try again
                  </button>
                  <button type="button" className="ghost-btn" onClick={onBack}>
                    Go back
                  </button>
                </div>
              </article>
            ) : !result ? (
              <article className="coach-card coach-card--loading">
                <div className="scan-top">
                  <span className="scan-kicker">
                    <span className="live-dot" aria-hidden="true" />
                    Stockfish at work
                  </span>
                  <span className="scan-depth">
                    {engineOption.engineLabel}, depth {progress.depth}, on your device
                  </span>
                </div>
                <h2 className="coach-title">
                  {progress.completed === 0 ? "Loading Stockfish." : "Checking every move."}
                </h2>
                <p className="coach-text">
                  {progress.completed === 0
                    ? `${engineOption.engineLabel} is starting in your browser. The ${engineOption.sizeLabel} model stays on this device for later reviews.`
                    : `Checking position ${currentNumber} of ${progress.total}. The board follows the scan.`}
                </p>
                <div
                  className="scan-progress"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  aria-label="Review progress"
                >
                  <span style={{ transform: `scaleX(${pct / 100})` }} />
                </div>
                <div className="scan-meta">
                  <strong>{pct}%</strong>
                  <span>
                    {progress.completed} of {progress.total} positions
                  </span>
                </div>
                <ul className="scan-list">
                  <li className={progress.completed > 0 ? "is-done" : "is-active"}>
                    {progress.completed > 0 ? <Check size={15} /> : <LoaderCircle size={15} className="spin" />}
                    Load the engine
                  </li>
                  <li className={progress.completed > 0 ? "is-active" : ""}>
                    {progress.completed > 0 ? <LoaderCircle size={15} className="spin" /> : <Circle size={15} />}
                    Check each position
                  </li>
                  <li>
                    <Circle size={15} />
                    Write the review
                  </li>
                </ul>
                <p className="scan-tip">
                  <Lightbulb size={15} aria-hidden="true" />
                  {engineOption.timeHint} You can watch the board follow the scan while you wait.
                </p>
              </article>
            ) : (
              <>
                <CoachPanel
                  game={game}
                  review={result}
                  ply={safePly}
                  focusColor={focusColor}
                />
                <MoveList
                  moves={result.moves}
                  selectedPly={safePly}
                  focusColor={focusColor}
                  onSelect={setPly}
                />
              </>
            )}
          </aside>
        </div>

        {result ? (
          <GameReport
            game={game}
            review={result}
            focusColor={focusColor}
            onJumpToPly={jumpToPly}
          />
        ) : null}
      </main>
    </div>
  );
}
