import { clamp, formatEval, winProbabilityWhite } from "../lib/format";
import type { Color, EngineScore } from "../types";

interface EvalBarProps {
  score?: EngineScore;
  terminalLabel?: string;
  orientation?: Color;
  pending?: boolean;
}

export function EvalBar({
  score = { type: "cp", value: 0 },
  terminalLabel,
  orientation = "w",
  pending = false,
}: EvalBarProps) {
  const whiteProb = winProbabilityWhite(score);
  const bottomColor: Color = orientation;
  const bottomProb = bottomColor === "w" ? whiteProb : 1 - whiteProb;

  const decisive =
    terminalLabel === "Checkmate" ||
    score.type === "mate" ||
    Math.abs(score.value) >= 9000;
  const percent = pending
    ? 50
    : decisive
      ? (bottomProb >= 0.5 ? 100 : 0)
      : clamp(bottomProb * 100, 4, 96);

  const tie = Math.abs(bottomProb - 0.5) < 1e-9;
  const bottomAhead = tie ? bottomColor === "w" : bottomProb > 0.5;
  const labelAtBottom = bottomAhead;
  const label = pending ? "…" : formatEval(score, terminalLabel);
  const whiteAhead = whiteProb >= 0.5;
  const title = pending
    ? "Engine evaluation pending"
    : `Evaluation: ${formatEval(score, terminalLabel)} for White`;

  return (
    <div
      className={`eval-bar ${orientation === "b" ? "eval-bar--flipped" : ""} ${pending ? "eval-bar--pending" : ""}`}
      title={title}
      role="img"
      aria-label={title}
    >
      <div className="eval-bar__track">
        <div className="eval-bar__fill" style={{ transform: `scaleY(${percent / 100})` }} />
      </div>
      {!pending ? (
        <span
          className={`eval-bar__label ${labelAtBottom ? "eval-bar__label--bottom" : "eval-bar__label--top"} ${
            whiteAhead ? "eval-bar__label--on-light" : "eval-bar__label--on-dark"
          }`}
        >
          {label}
        </span>
      ) : null}
    </div>
  );
}
