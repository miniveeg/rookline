import { ArrowUpRight } from "lucide-react";
import { CLASS_META } from "../lib/classifications";
import {
  buildExplanation,
  coachContext,
  coachHeadline,
  shouldShowAlternative,
} from "../lib/coach";
import { formatEval, formatMoveLabel, formatSanLine } from "../lib/format";
import type { Color, GameData, ReviewResult } from "../types";
import { Board } from "./Board";
import { ClassIcon, ClassPill } from "./ClassBadge";

interface CoachPanelProps {
  game: GameData;
  review: ReviewResult;
  ply: number;
  focusColor: Color;
}

export function CoachPanel({ game, review, ply, focusColor }: CoachPanelProps) {
  if (ply === 0) {
    const start = review.positions[0];
    const firstLine = start.lines[0]?.sanMoves ?? [];
    return (
      <article className="coach-card coach-card--intro" aria-live="polite">
        <div className="coach-head">
          <div className="coach-head__text">
            <div className="coach-mover">Game start</div>
            <h2 className="coach-title">Start of the game.</h2>
          </div>
          <div className="coach-eval">
            <strong>{formatEval(start.scoreWhite)}</strong>
            <span>eval for White</span>
          </div>
        </div>
        <p className="coach-text">
          The opening is <strong>{game.openingName}</strong>. Use the arrows or the move list to
          step through the game. Each move shows the engine’s rating and a better move when one
          exists.
        </p>
        {firstLine.length > 0 ? (
          <div className="idea-card idea-card--plain">
            <div className="idea-card__body">
              <span className="idea-label">Engine’s first line</span>
              <div className="idea-move-big">{formatSanLine(firstLine, 1, 6)}</div>
              <p className="idea-note">
                This is the line Stockfish expects if both sides play its top choices.
              </p>
            </div>
          </div>
        ) : null}
      </article>
    );
  }

  const move = review.moves[ply - 1];
  const meta = CLASS_META[move.category];
  const ctx = coachContext(game, move, focusColor);
  const explanation = buildExplanation(game, move, focusColor);
  const showAlternative = shouldShowAlternative(move);
  const isBad = meta.tone === "negative";
  const bestLabel = formatMoveLabel(move.ply, move.color, move.bestSan);
  const primaryLineSan = move.bestLineSan.length > 0 ? move.bestLineSan : [move.bestSan];
  const primaryLine = formatSanLine(primaryLineSan, move.ply, 6);
  const secondLine = move.topLines[1];
  const showSecondLine =
    showAlternative &&
    secondLine &&
    secondLine.lineSan.length > 0 &&
    secondLine.uci &&
    secondLine.uci !== move.bestUci;

  const ideaLabel = isBad ? "Play instead" : showAlternative ? "Another good move" : "Engine’s choice";

  return (
    <article className="coach-card" data-class={move.category} aria-live="polite">
      <div className="coach-head">
        <div className="coach-head__badge">
          <ClassIcon kind={move.category} size="lg" />
        </div>
        <div className="coach-head__text">
          <div className="coach-mover">
            <span className={ctx.isFocus ? "is-you" : "is-opp"}>
              {ctx.isFocus ? "Your move" : "Opponent move"}
            </span>
            <span className="coach-mover__move">
              {formatMoveLabel(move.ply, move.color, move.san)}
            </span>
          </div>
          <h2 className="coach-title">{coachHeadline(move)}</h2>
          <div className="coach-pill-row">
            <ClassPill kind={move.category} />
            {move.category === "brilliant" && move.isSacrifice ? (
              <span className="coach-extra-tag">Sound sacrifice</span>
            ) : null}
            {move.playedBest && move.category !== "best" && move.category !== "book" && move.category !== "forced" ? (
              <span className="coach-extra-tag">Top engine move</span>
            ) : null}
          </div>
        </div>
        <div className="coach-eval">
          <strong>{formatEval(move.evalAfter, move.terminalAfter)}</strong>
          <span>eval for White</span>
        </div>
      </div>

      <p className="coach-text">{explanation}</p>

      <div className="coach-stats">
        <div className="coach-stat">
          <span>Before</span>
          <strong>{formatEval(move.evalBefore)}</strong>
        </div>
        <div className="coach-stat">
          <span>After</span>
          <strong>{formatEval(move.evalAfter, move.terminalAfter)}</strong>
        </div>
        <div className="coach-stat">
          <span>Win chance lost</span>
          <strong className={move.winDrop >= 5 ? "is-warn" : ""}>{Math.round(move.winDrop)}%</strong>
        </div>
      </div>

      <div className="idea-card">
        <div className="idea-card__body">
          <div className="idea-card__label-row">
            <span className="idea-label">{ideaLabel}</span>
            {isBad ? <ArrowUpRight size={15} aria-hidden="true" /> : null}
          </div>
          <div className="idea-move-big">{bestLabel}</div>
          <p className="idea-note">
            {showAlternative
              ? `Instead of ${move.san}, the engine chose ${move.bestSan}.`
              : move.playedBest
                ? "This is the move the engine chose."
                : `The engine’s top choice was ${move.bestSan}.`}
          </p>
          <div className="pv-line">
            <span>Line</span>
            <code>{primaryLine}</code>
          </div>
          {showSecondLine ? (
            <div className="pv-line pv-line--alt">
              <span>Also good</span>
              <code>{formatSanLine(secondLine.lineSan, move.ply, 4)}</code>
            </div>
          ) : null}
        </div>
        {showAlternative ? (
          <div className="idea-card__board">
            <Board
              fen={move.bestFen}
              orientation={move.color}
              arrows={[
                {
                  from: move.bestUci.slice(0, 2),
                  to: move.bestUci.slice(2, 4),
                  color: "good",
                },
              ]}
              mini
            />
            <span>After {move.bestSan}</span>
          </div>
        ) : null}
      </div>
    </article>
  );
}

