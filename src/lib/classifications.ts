import type { Classification } from "../types";

export interface ClassificationMeta {
  label: string;
  plural: string;
  blurb: string;
  glyph: string;
  glyphIcon?: "book" | "forced";
  tone: "positive" | "neutral" | "negative";
}

export const CLASS_ORDER: Classification[] = [
  "brilliant",
  "great",
  "tricky",
  "best",
  "excellent",
  "good",
  "book",
  "forced",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
];

export const CLASS_META: Record<Classification, ClassificationMeta> = {
  brilliant: {
    label: "Brilliant",
    plural: "Brilliant",
    blurb: "A sound piece sacrifice that keeps a good position.",
    glyph: "!!",
    tone: "positive",
  },
  great: {
    label: "Great",
    plural: "Great",
    blurb: "The only move that keeps the advantage.",
    glyph: "!",
    tone: "positive",
  },
  tricky: {
    label: "Tricky",
    plural: "Tricky",
    blurb: "A good move or small slip that sets a hard-to-see threat.",
    glyph: "?!",
    tone: "positive",
  },
  best: {
    label: "Best",
    plural: "Best",
    blurb: "The engine’s top choice.",
    glyph: "★",
    tone: "positive",
  },
  excellent: {
    label: "Excellent",
    plural: "Excellent",
    blurb: "Nearly as strong as the top choice.",
    glyph: "✓",
    tone: "positive",
  },
  good: {
    label: "Good",
    plural: "Good",
    blurb: "Reasonable, but a sharper move existed.",
    glyph: "✓",
    tone: "positive",
  },
  book: {
    label: "Book",
    plural: "Book",
    blurb: "A standard opening move.",
    glyph: "",
    glyphIcon: "book",
    tone: "neutral",
  },
  forced: {
    label: "Forced",
    plural: "Forced",
    blurb: "The only legal move.",
    glyph: "",
    glyphIcon: "forced",
    tone: "neutral",
  },
  inaccuracy: {
    label: "Inaccuracy",
    plural: "Inaccuracies",
    blurb: "Lets part of the advantage slip.",
    glyph: "?!",
    tone: "negative",
  },
  mistake: {
    label: "Mistake",
    plural: "Mistakes",
    blurb: "A clear error that changes the position.",
    glyph: "?",
    tone: "negative",
  },
  miss: {
    label: "Miss",
    plural: "Misses",
    blurb: "Fails to punish the opponent’s mistake.",
    glyph: "×",
    tone: "negative",
  },
  blunder: {
    label: "Blunder",
    plural: "Blunders",
    blurb: "A serious error that can decide the game.",
    glyph: "??",
    tone: "negative",
  },
};

export function emptyCounts(): Record<Classification, number> {
  return {
    brilliant: 0,
    great: 0,
    tricky: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    forced: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

/**
 * The three highest-rated move types that actually occurred, in rating order.
 * Ranking by quality keeps Brilliant, Great, and Tricky visible even when they
 * are rare, instead of hiding them behind the most common type.
 */
export function topMoveTypes(
  counts: Record<Classification, number>,
  limit = 3,
): Classification[] {
  return CLASS_ORDER.filter((kind) => counts[kind] > 0).slice(0, limit);
}
