import { BookOpen, ChevronsRight } from "lucide-react";
import { CLASS_META } from "../lib/classifications";
import type { Classification } from "../types";

export function ClassIcon({
  kind,
  size = "md",
}: {
  kind: Classification;
  size?: "sm" | "md" | "lg";
}) {
  const meta = CLASS_META[kind];
  const iconSize = size === "sm" ? 11 : size === "lg" ? 22 : 15;

  return (
    <span className={`class-icon class-icon--${size}`} data-class={kind} aria-hidden="true">
      {meta.glyphIcon === "book" ? (
        <BookOpen size={iconSize} strokeWidth={2.6} />
      ) : meta.glyphIcon === "forced" ? (
        <ChevronsRight size={iconSize} strokeWidth={2.6} />
      ) : (
        <span className="class-icon__glyph">{meta.glyph}</span>
      )}
    </span>
  );
}

export function ClassPill({ kind }: { kind: Classification }) {
  const meta = CLASS_META[kind];
  return (
    <span className="class-pill" data-class={kind}>
      <ClassIcon kind={kind} size="sm" />
      <span>{meta.label}</span>
    </span>
  );
}
