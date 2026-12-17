import { useEffect, useRef } from "react";
import { CLASS_META } from "../lib/classifications";
import type { Color, MoveAnalysis } from "../types";
import { ClassIcon } from "./ClassBadge";

interface MoveListProps {
  moves: MoveAnalysis[];
  selectedPly: number;
  focusColor: Color;
  onSelect: (ply: number) => void;
}

interface MoveButtonProps {
  move: MoveAnalysis;
  selected: boolean;
  focus: boolean;
  onSelect: (ply: number) => void;
  registerRef: (ply: number, element: HTMLButtonElement | null) => void;
}

function MoveButton({ move, selected, focus, onSelect, registerRef }: MoveButtonProps) {
  const meta = CLASS_META[move.category];
  return (
    <button
      type="button"
      ref={(element) => registerRef(move.ply, element)}
      className={[
        "move-btn",
        selected ? "is-selected" : "",
        focus ? "is-focus" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-class={move.category}
      onClick={() => onSelect(move.ply)}
      title={`${meta.label}: ${meta.blurb}`}
      aria-label={`Move ${move.moveNumber}${move.color === "w" ? "." : "..."} ${move.san}, ${meta.label}`}
      aria-current={selected ? "true" : undefined}
    >
      <ClassIcon kind={move.category} size="sm" />
      <span className="move-san">{move.san}</span>
    </button>
  );
}

export function MoveList({ moves, selectedPly, focusColor, onSelect }: MoveListProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonsRef = useRef<Map<number, HTMLButtonElement>>(new Map());

  useEffect(() => {
    const container = containerRef.current;
    const button = buttonsRef.current.get(selectedPly);
    if (!container || !button) return;

    // Measure the button against the scroll box itself. offsetTop is relative
    // to the page, which made the list jump to the bottom on every click.
    const containerRect = container.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const top = buttonRect.top - containerRect.top + container.scrollTop;
    const bottom = top + buttonRect.height;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;
    const padding = 8;

    if (top < viewTop) {
      container.scrollTo({ top: Math.max(0, top - padding), behavior: "smooth" });
    } else if (bottom > viewBottom) {
      container.scrollTo({
        top: Math.min(container.scrollHeight, bottom - container.clientHeight + padding),
        behavior: "smooth",
      });
    }
  }, [selectedPly]);

  function registerRef(ply: number, element: HTMLButtonElement | null) {
    if (element) buttonsRef.current.set(ply, element);
    else buttonsRef.current.delete(ply);
  }

  const rows = [];
  for (let index = 0; index < moves.length; index += 2) {
    const white = moves[index];
    const black = moves[index + 1];
    rows.push({ number: white.moveNumber, white, black });
  }

  return (
    <section className="movelist-card" aria-label="Move list">
      <div className="movelist-head">
        <h3>Moves</h3>
        <span>{moves.length} moves</span>
      </div>
      <div className="movelist-scroll" ref={containerRef}>
        <div className="movelist-rows">
          {rows.map((row) => (
            <div className="movelist-row" key={row.number}>
              <span className="movelist-number">{row.number}.</span>
              <MoveButton
                move={row.white}
                selected={selectedPly === row.white.ply}
                focus={row.white.color === focusColor}
                onSelect={onSelect}
                registerRef={registerRef}
              />
              {row.black ? (
                <MoveButton
                  move={row.black}
                  selected={selectedPly === row.black.ply}
                  focus={row.black.color === focusColor}
                  onSelect={onSelect}
                  registerRef={registerRef}
                />
              ) : (
                <span className="movelist-empty" aria-hidden="true" />
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="movelist-legend">
        <span>
          <i className="legend-dot legend-dot--positive" /> Best or better
        </span>
        <span>
          <i className="legend-dot legend-dot--negative" /> Mistake or worse
        </span>
      </div>
    </section>
  );
}
