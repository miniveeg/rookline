import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowUpRight, CheckCircle2, Lightbulb } from "lucide-react";
import { CLASS_META, CLASS_ORDER, topMoveTypes } from "../lib/classifications";
import { buildCoachNote, momentNote } from "../lib/coach";
import { playerName } from "../lib/format";
import type { Color, GameData, MoveAnalysis, ReviewResult } from "../types";
import { ClassIcon } from "./ClassBadge";

interface GameReportProps {
  game: GameData;
  review: ReviewResult;
  focusColor: Color;
  onJumpToPly: (ply: number) => void;
}

const MOMENT_CATEGORIES = new Set(["brilliant", "great", "miss", "mistake", "blunder"]);

function useInView<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const target = ref.current;
    if (!target) return;

    let done = false;
    let observer: IntersectionObserver | null = null;

    const reveal = () => {
      if (done) return;
      const rect = target.getBoundingClientRect();
      const height = window.innerHeight || document.documentElement.clientHeight;
      if (rect.top < height * 0.9 && rect.bottom > 0) {
        done = true;
        setInView(true);
        observer?.disconnect();
        window.removeEventListener("scroll", reveal);
        window.removeEventListener("resize", reveal);
      }
    };

    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          if (done) return;
          if (entries.some((entry) => entry.isIntersecting)) {
            done = true;
            setInView(true);
            observer?.disconnect();
            window.removeEventListener("scroll", reveal);
            window.removeEventListener("resize", reveal);
          }
        },
        { threshold: 0.2 },
      );
      observer.observe(target);
    }

    window.addEventListener("scroll", reveal, { passive: true });
    window.addEventListener("resize", reveal);
    reveal();

    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", reveal);
      window.removeEventListener("resize", reveal);
    };
  }, []);

  return [ref, inView] as const;
}

function useCountUp(target: number, active: boolean, duration = 600): number {
  const [value, setValue] = useState(0);
  const currentRef = useRef(0);

  useEffect(() => {
    if (!active) return;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      currentRef.current = target;
      setValue(target);
      return;
    }
    const from = currentRef.current;
    if (from === target) {
      setValue(target);
      return;
    }

    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (target - from) * eased;
      currentRef.current = next;
      setValue(next);
      if (progress < 1) {
        frame = requestAnimationFrame(tick);
      } else {
        currentRef.current = target;
        setValue(target);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, active, duration]);

  return value;
}

function AccuracyValue({ value, active }: { value: number | null; active: boolean }) {
  const shown = useCountUp(value ?? 0, active && value !== null);
  if (value === null) return <strong>—</strong>;
  return <strong>{shown.toFixed(1)}</strong>;
}

function momentImportance(move: MoveAnalysis): number {
  if (move.category === "brilliant") return 100 + move.winDrop;
  if (move.category === "great") return 80 + move.winDrop;
  return move.winDrop;
}

function formatResultChip(result: string): string {
  if (result === "1/2-1/2") return "½–½";
  return result.replace("-", "–");
}

export function GameReport({ game, review, focusColor, onJumpToPly }: GameReportProps) {
  const [accuracyRef, accuracyInView] = useInView<HTMLDivElement>();
  const note = useMemo(
    () => buildCoachNote(game, review, focusColor),
    [game, review, focusColor],
  );

  const moments = useMemo(() => {
    return review.moves
      .filter((move) => move.color === focusColor && MOMENT_CATEGORIES.has(move.category))
      .sort((a, b) => momentImportance(b) - momentImportance(a))
      .slice(0, 5)
      .sort((a, b) => a.ply - b.ply);
  }, [review.moves, focusColor]);

  const sides: Array<{ color: Color; label: string; name: string }> = [
    {
      color: "w",
      label: "White",
      name: playerName(game.white.username, "White"),
    },
    {
      color: "b",
      label: "Black",
      name: playerName(game.black.username, "Black"),
    },
  ];

  const focusSummary = review.summaries[focusColor];
  const focusLabel = focusColor === "w" ? "White" : "Black";
  const focusName = playerName(
    focusColor === "w" ? game.white.username : game.black.username,
    focusLabel,
  );

  return (
    <section className="report" aria-labelledby="report-title">
      <div className="report-head">
        <div>
          <h2 id="report-title">Game report</h2>
          <p className="report-sub">Where the game turned, and what to work on next.</p>
        </div>
        <p className="report-focus">
          Reviewing <strong>{focusName}</strong> as {focusLabel}
        </p>
      </div>

      <div className="accuracy-grid" ref={accuracyRef}>
        {sides.map((side) => {
          const summary = review.summaries[side.color];
          const accuracy = summary.accuracy ?? 0;
          const topMoves =
            summary.counts.brilliant +
            summary.counts.great +
            summary.counts.best +
            summary.counts.excellent;
          const topTypes = topMoveTypes(summary.counts);
          const isFocus = side.color === focusColor;
          return (
            <article
              key={side.color}
              className={`accuracy-card ${isFocus ? "is-focus" : ""}`}
              data-side={side.color}
            >
              <div className="accuracy-card__top">
                <span className="side-label">
                  <span className={`piece-dot piece-dot--${side.color}`} aria-hidden="true" />
                  {side.label}
                </span>
                {isFocus ? <span className="you-ribbon">You</span> : null}
                <span className="accuracy-card__name">{side.name}</span>
              </div>
              <div className="accuracy-card__score">
                <AccuracyValue value={summary.accuracy} active={accuracyInView} />
                <span>
                  %<small>accuracy</small>
                </span>
              </div>
              <div className="meter" aria-hidden="true">
                <span style={{ width: `${Math.max(0, Math.min(100, accuracy))}%` }} />
              </div>
              <p className="accuracy-card__sub">
                {summary.moveCount === 0
                  ? "No moves played."
                  : `${topMoves} of ${summary.moveCount} moves were rated Excellent or better.`}
              </p>
              {topTypes.length > 0 ? (
                <div className="top-move-types">
                  <span className="sr-only">Top 3 move types for {side.name}:</span>
                  {topTypes.map((kind, index) => {
                    const meta = CLASS_META[kind];
                    const count = summary.counts[kind];
                    return (
                      <span
                        className="top-move-type"
                        data-class={kind}
                        key={kind}
                        style={{ "--i": index } as CSSProperties}
                      >
                        <ClassIcon kind={kind} size="md" />
                        <span className="top-move-type__count">
                          <strong>{count}</strong> {count === 1 ? meta.label : meta.plural}
                        </span>
                      </span>
                    );
                  })}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <div className="report-grid">
        <article className="report-card breakdown-card">
          <div className="report-card__head">
            <h3>All move types</h3>
            <p>
              {focusName}, as {focusLabel}: {focusSummary.moveCount} moves
            </p>
          </div>
          <div className="breakdown-grid">
            {CLASS_ORDER.map((kind) => {
              const count = focusSummary.counts[kind];
              const meta = CLASS_META[kind];
              return (
                <div
                  key={kind}
                  className={`breakdown-item ${count === 0 ? "is-zero" : ""}`}
                  data-class={kind}
                >
                  <ClassIcon kind={kind} size="sm" />
                  <div>
                    <strong>{count}</strong>
                    <span>{count === 1 ? meta.label : meta.plural}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </article>

        <article className="report-card moments-card">
          <div className="report-card__head">
            <h3>Key moments</h3>
            <p>The moves that changed the game.</p>
          </div>
          {moments.length === 0 ? (
            <div className="moments-empty">
              <CheckCircle2 size={24} aria-hidden="true" />
              <div>
                <strong>No big swings.</strong>
                <span>No brilliants, misses, mistakes, or blunders in these moves.</span>
              </div>
            </div>
          ) : (
            <div className="moments-list">
              {moments.map((move) => (
                <button
                  type="button"
                  className="moment-row"
                  key={move.ply}
                  data-class={move.category}
                  onClick={() => onJumpToPly(move.ply)}
                  aria-label={`Go to move ${move.moveNumber}${move.color === "w" ? "." : "..."} ${move.san}: ${momentNote(move)}`}
                >
                  <ClassIcon kind={move.category} size="md" />
                  <span className="moment-row__move">
                    {move.moveNumber}
                    {move.color === "w" ? "." : "…"} {move.san}
                  </span>
                  <span className="moment-row__note">{momentNote(move)}</span>
                  <ArrowUpRight size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </article>
      </div>

      <article className="coach-note">
        <span className="coach-note__icon">
          <Lightbulb size={20} aria-hidden="true" />
        </span>
        <div>
          <h3>What to work on</h3>
          <p>{note}</p>
        </div>
      </article>

      <p className="report-fineprint">
        Ratings come from {review.engineLabel} at depth {review.depth}, running on your device.
        Move labels use expected-points bands and a rating-aware curve, plus sacrifice, threat,
        and only-move checks. Accuracy uses an engine-calibrated scoring curve.
        They follow the chess.com review style, but they are not official chess.com ratings. Game result:{" "}
        {formatResultChip(game.result)} ({game.resultLabel}).
      </p>
    </section>
  );
}
