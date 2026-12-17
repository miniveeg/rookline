import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Chess } from "chess.js";
import type { Color } from "../types";

export type ArrowColor = "good" | "bad" | "neutral";

export interface BoardArrow {
  from: string;
  to: string;
  color: ArrowColor;
}

interface BoardProps {
  fen: string;
  orientation?: Color;
  lastMove?: { from: string; to: string } | null;
  arrows?: BoardArrow[];
  mini?: boolean;
  className?: string;
  animate?: boolean;
}

type Cell = string | null;
interface SlideVector {
  dx: number;
  dy: number;
}
interface BoardSnapshot {
  fen: string;
  orientation: Color;
  grid: Cell[][];
  canAnimate: boolean;
}

const FILES = "abcdefgh";

function squareToPoint(square: string, orientation: Color) {
  const file = Math.max(0, Math.min(7, FILES.indexOf(square[0])));
  const rank = Math.max(1, Math.min(8, Number(square[1]) || 1));
  const col = orientation === "w" ? file : 7 - file;
  const row = orientation === "w" ? 8 - rank : rank - 1;
  return { x: col + 0.5, y: row + 0.5 };
}

function squareName(row: number, col: number): string {
  return `${FILES[col]}${8 - row}`;
}

/**
 * Compare the old and new board and find pieces that moved to a new square.
 * A single chess move changes at most four squares, which keeps jumps from
 * animating across half the board.
 */
function computeSlides(
  prevGrid: Cell[][],
  nextGrid: Cell[][],
  orientation: Color,
): Map<string, SlideVector> {
  const slides = new Map<string, SlideVector>();
  const removed: Array<{ row: number; col: number; code: string }> = [];
  const added: Array<{ row: number; col: number; code: string }> = [];
  let changed = 0;

  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 1) {
      const before = prevGrid[row][col];
      const after = nextGrid[row][col];
      if (before === after) continue;
      changed += 1;
      if (before) removed.push({ row, col, code: before });
      if (after) added.push({ row, col, code: after });
    }
  }

  if (changed === 0 || changed > 4) return slides;

  const used = new Set<number>();
  for (const piece of added) {
    let index = removed.findIndex((item, i) => !used.has(i) && item.code === piece.code);
    if (index === -1 && piece.code[1] !== "P") {
      // Promotion: the new piece takes the place of a pawn that left the board.
      index = removed.findIndex(
        (item, i) => !used.has(i) && item.code === `${piece.code[0]}P`,
      );
    }
    if (index === -1) continue;
    used.add(index);
    const origin = removed[index];
    const fromCol = orientation === "w" ? origin.col : 7 - origin.col;
    const fromRow = orientation === "w" ? origin.row : 7 - origin.row;
    const toCol = orientation === "w" ? piece.col : 7 - piece.col;
    const toRow = orientation === "w" ? piece.row : 7 - piece.row;
    const dx = fromCol - toCol;
    const dy = fromRow - toRow;
    if (dx !== 0 || dy !== 0) {
      slides.set(squareName(piece.row, piece.col), { dx, dy });
    }
  }

  return slides;
}

function ArrowShape({
  arrow,
  orientation,
  index,
  count,
}: {
  arrow: BoardArrow;
  orientation: Color;
  index: number;
  count: number;
}) {
  if (!/^[a-h][1-8]$/.test(arrow.from) || !/^[a-h][1-8]$/.test(arrow.to)) return null;
  const a = squareToPoint(arrow.from, orientation);
  const b = squareToPoint(arrow.to, orientation);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 0.1) return null;

  const ux = dx / length;
  const uy = dy / length;
  const px = -uy;
  const py = ux;
  const shift = count > 1 ? (index - (count - 1) / 2) * 0.14 : 0;

  const startX = a.x + ux * 0.2 + px * shift;
  const startY = a.y + uy * 0.2 + py * shift;
  const tipX = b.x - ux * 0.07 + px * shift;
  const tipY = b.y - uy * 0.07 + py * shift;
  const headLength = 0.34;
  const headHalf = 0.19;
  const baseX = tipX - ux * headLength;
  const baseY = tipY - uy * headLength;

  const lineEndX = b.x - ux * (headLength * 0.82) + px * shift;
  const lineEndY = b.y - uy * (headLength * 0.82) + py * shift;

  const points = [
    `${tipX},${tipY}`,
    `${baseX + px * headHalf},${baseY + py * headHalf}`,
    `${baseX - px * headHalf},${baseY - py * headHalf}`,
  ].join(" ");

  return (
    <g className={`board-arrow-group board-arrow-group--${arrow.color}`}>
      <line
        className="board-arrow-line"
        x1={startX}
        y1={startY}
        x2={lineEndX}
        y2={lineEndY}
        strokeWidth={0.11}
        strokeLinecap="round"
        pathLength={1}
      />
      <polygon className="board-arrow-head" points={points} />
    </g>
  );
}

export function Board({
  fen,
  orientation = "w",
  lastMove = null,
  arrows = [],
  mini = false,
  className = "",
  animate = true,
}: BoardProps) {
  const { grid, checkSquare } = useMemo(() => {
    const chess = new Chess(fen);
    const raw = chess.board();
    const nextGrid: Cell[][] = raw.map((row) =>
      row.map((piece) => (piece ? `${piece.color}${piece.type.toUpperCase()}` : null)),
    );
    let check: string | null = null;
    if (chess.inCheck()) {
      const turn = chess.turn();
      for (let row = 0; row < 8; row += 1) {
        for (let col = 0; col < 8; col += 1) {
          const piece = raw[row][col];
          if (piece && piece.type === "k" && piece.color === turn) {
            check = `${FILES[col]}${8 - row}`;
          }
        }
      }
    }
    return { grid: nextGrid, checkSquare: check };
  }, [fen]);

  const [slides, setSlides] = useState<Map<string, SlideVector>>(() => new Map());
  const previousRef = useRef<BoardSnapshot | null>(null);
  const canAnimate = animate && !mini;

  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = { fen, orientation, grid, canAnimate };

    if (
      !canAnimate ||
      !previous ||
      !previous.canAnimate ||
      previous.fen === fen ||
      previous.orientation !== orientation
    ) {
      setSlides((current) => (current.size > 0 ? new Map() : current));
      return;
    }

    setSlides(computeSlides(previous.grid, grid, orientation));
  }, [fen, orientation, grid, canAnimate]);

  const base = import.meta.env.BASE_URL || "/";
  const rowOrder = orientation === "w" ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const colOrder = orientation === "w" ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];

  const squares = [];
  for (let visualRow = 0; visualRow < 8; visualRow += 1) {
    for (let visualCol = 0; visualCol < 8; visualCol += 1) {
      const row = rowOrder[visualRow];
      const col = colOrder[visualCol];
      const square = `${FILES[col]}${8 - row}`;
      const code = grid[row][col];
      const isLight = (row + col) % 2 === 0;
      const isLast = lastMove !== null && (lastMove.from === square || lastMove.to === square);
      const isCheck = checkSquare === square;
      const slide = code ? slides.get(square) : undefined;

      squares.push(
        <div
          key={square}
          className={[
            "square",
            isLight ? "square--light" : "square--dark",
            isLast ? "square--last" : "",
            isCheck ? "square--check" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {!mini && visualCol === 0 ? <span className="coord coord--rank">{8 - row}</span> : null}
          {!mini && visualRow === 7 ? <span className="coord coord--file">{FILES[col]}</span> : null}
          {code ? (
            <img
              key={`${square}-${code}`}
              className={`piece ${slide ? "piece--slide" : ""}`}
              style={
                slide
                  ? ({
                      "--slide-x": `${slide.dx * 12.5}cqw`,
                      "--slide-y": `${slide.dy * 12.5}cqw`,
                    } as CSSProperties)
                  : undefined
              }
              src={`${base}pieces/${code}.svg`}
              alt=""
              draggable={false}
            />
          ) : null}
        </div>,
      );
    }
  }

  return (
    <div
      className={`board ${mini ? "board--mini" : ""} ${className}`.trim()}
      role="img"
      aria-label="Chess board"
    >
      <div className="board__squares">{squares}</div>
      {arrows.length > 0 ? (
        <svg className="board__arrows" viewBox="0 0 8 8" aria-hidden="true">
          {arrows.map((arrow, index) => (
            <ArrowShape
              key={`${arrow.from}-${arrow.to}-${index}`}
              arrow={arrow}
              orientation={orientation}
              index={index}
              count={arrows.length}
            />
          ))}
        </svg>
      ) : null}
    </div>
  );
}
