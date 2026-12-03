/**
 * SVG glyph primitives for the letter-note score. Every mark on the page — the
 * score itself, the reading key, the empty-state sample and the tempo mark —
 * is drawn with these, so what the key explains is exactly what the page shows.
 *
 * All components render SVG elements (use them inside an <svg>). Colours come
 * from CSS classes in notation.css (`nt-*`), which map to the score tokens and
 * are remapped for print and forced-colors.
 */
import type { ReactNode } from "react";
import { AccidentalPath } from "../Accidental";
import { RHYTHM, TYPE, noteLabelMetrics, stemX, textWidth } from "./metrics";
import type { NoteLabelStyle } from "./metrics";

const round = (value: number) => Math.round(value * 100) / 100;

/** Path for an ellipse centred at (cx, cy) rotated by `angle` degrees (two arcs). */
export function ellipsePath(cx: number, cy: number, rx: number, ry: number, angle = 0): string {
  const t = angle * Math.PI / 180;
  const dx = rx * Math.cos(t);
  const dy = rx * Math.sin(t);
  return `M ${round(cx - dx)} ${round(cy - dy)} A ${rx} ${ry} ${angle} 1 0 ${round(cx + dx)} ${round(cy + dy)} A ${rx} ${ry} ${angle} 1 0 ${round(cx - dx)} ${round(cy - dy)} Z`;
}

// ---------------------------------------------------------------------------
// Pitch label
// ---------------------------------------------------------------------------

/**
 * A letter-note label: letter, drawn accidental, octave digit.
 * `x` is the horizontal centre (or left edge with `align="start"`), `y` the letter baseline.
 * `labelStyle="tied"` draws the outline style in parentheses used for a held (tied) note.
 */
export function NoteLabel({ name, octave, x, y, labelStyle = "normal", align = "center", scale = 1, className }: {
  name: string; octave: number | null; x: number; y: number;
  labelStyle?: NoteLabelStyle; align?: "center" | "start"; scale?: number; className?: string;
}) {
  const metrics = noteLabelMetrics(name, octave, labelStyle, scale);
  const left = align === "center" ? x - metrics.width / 2 : x;
  const tied = labelStyle === "tied";
  const textClass = tied ? "nt-pitch nl-tied" : "nt-pitch";
  const weight = tied ? 500 : 700;
  return <g className={`nt-label${tied ? " nt-label-tied" : ""}${className ? ` ${className}` : ""}`}>
    {metrics.parens && <text className="nt-pitch nl-paren" x={round(left + metrics.parens.open)} y={y}
      fontSize={round(metrics.parens.size)}>(</text>}
    <text className={textClass} x={round(left + metrics.letter.x)} y={y} fontSize={round(metrics.size)}
      fontWeight={weight}>{metrics.letter.text}</text>
    {metrics.accidental && <AccidentalPath kind={metrics.accidental.kind} x={round(left + metrics.accidental.x)}
      y={y} size={metrics.size} className={textClass} />}
    {metrics.octave && <text className={textClass} x={round(left + metrics.octave.x)} y={round(y + metrics.octave.dy)}
      fontSize={round(metrics.octaveSize)} fontWeight={weight}>{metrics.octave.text}</text>}
    {metrics.parens && <text className="nt-pitch nl-paren" x={round(left + metrics.parens.close)} y={y}
      fontSize={round(metrics.parens.size)}>)</text>}
  </g>;
}

/** Plain text label in the pitch slot (percussion names outside the drum grid). */
export function TextLabel({ text, x, y, size = TYPE.letter * 0.85 }: { text: string; x: number; y: number; size?: number }) {
  return <text className="nt-pitch" x={x} y={y} fontSize={size} fontWeight={600} textAnchor="middle">{text}</text>;
}

// ---------------------------------------------------------------------------
// Rhythm line: noteheads, stems, flags, beams, dots, extenders
// ---------------------------------------------------------------------------

export type NoteheadKind = "filled" | "hollow" | "whole";

/** A notehead centred at (x, y). Hollow = half note, whole = whole note (no stem). */
export function Notehead({ x, y, kind, scale = 1, className }: {
  x: number; y: number; kind: NoteheadKind; scale?: number; className?: string;
}) {
  const cls = `nt-ink nt-head${className ? ` ${className}` : ""}`;
  if (kind === "filled") {
    return <path className={cls} d={ellipsePath(x, y, RHYTHM.headRx * scale, RHYTHM.headRy * scale, RHYTHM.headAngle)} />;
  }
  if (kind === "hollow") {
    return <path className={cls} fillRule="evenodd"
      d={`${ellipsePath(x, y, RHYTHM.headRx * scale, RHYTHM.headRy * scale, RHYTHM.headAngle)} ${ellipsePath(x, y, 4.3 * scale, 2.1 * scale, -32)}`} />;
  }
  return <path className={cls} fillRule="evenodd"
    d={`${ellipsePath(x, y, RHYTHM.wholeRx * scale, RHYTHM.wholeRy * scale, 0)} ${ellipsePath(x, y, 2.6 * scale, 3.9 * scale, -38)}`} />;
}

/** An up-stem for a notehead at `x`, from the head (`headY`) up to `topY`. */
export function Stem({ x, headY, topY, scale = 1 }: { x: number; headY: number; topY: number; scale?: number }) {
  const sx = stemX(x, scale);
  return <path className="nt-stroke nt-stem" d={`M ${round(sx)} ${round(headY - 1.2 * scale)} V ${round(topY)}`}
    strokeWidth={RHYTHM.stemWidth * scale} />;
}

const FLAG_PATH = "M0 0C0.4 4.6 3.6 7.4 6.6 10.4C9.6 13.5 9.9 17.5 7.6 21.4C8.5 16.4 6.2 13.4 0 10.6Z";

/** `count` flags hanging from the top of an up-stem whose head is at `x`. */
export function Flags({ x, topY, count, scale = 1 }: { x: number; topY: number; count: number; scale?: number }) {
  const sx = stemX(x, scale) - RHYTHM.stemWidth * scale / 2;
  return <g className="nt-ink nt-flags">
    {Array.from({ length: count }, (_, index) => <path key={index} d={FLAG_PATH}
      transform={`translate(${round(sx)} ${round(topY + index * RHYTHM.flagSpacing * scale)}) scale(${round(1.1 * scale)})`} />)}
  </g>;
}

/** One beam between two stem x positions (already offset with `stemX`), `level` 0 at the stem tops. */
export function Beam({ x1, x2, topY, level = 0, scale = 1 }: { x1: number; x2: number; topY: number; level?: number; scale?: number }) {
  const y = topY + level * RHYTHM.beamSpacing * scale;
  const half = RHYTHM.stemWidth * scale / 2;
  return <path className="nt-ink nt-beam"
    d={`M ${round(x1 - half)} ${round(y)} H ${round(x2 + half)} V ${round(y + RHYTHM.beamThickness * scale)} H ${round(x1 - half)} Z`} />;
}

/** Augmentation dot(s) to the right of a notehead at (x, y). */
export function AugmentationDots({ x, y, count, scale = 1 }: { x: number; y: number; count: number; scale?: number }) {
  return <g className="nt-ink nt-dots">
    {Array.from({ length: count }, (_, index) => <circle key={index} cx={round(x + (12.5 + index * 6) * scale)}
      cy={round(y - 2.2 * scale)} r={RHYTHM.dotRadius * scale} />)}
  </g>;
}

/** Duration extender: a line along the rhythm line showing how long a note is held. */
export function Extender({ x1, x2, y, className }: { x1: number; x2: number; y: number; className?: string }) {
  if (x2 - x1 < 1.5) return null;
  return <path className={`nt-extender${className ? ` ${className}` : ""}`} d={`M ${round(x1)} ${round(y)} H ${round(x2)}`}
    strokeWidth={RHYTHM.extenderWidth} strokeLinecap="round" />;
}

/** Slashed small flag for grace notes. */
export function GraceSlash({ x, topY, scale = 0.7 }: { x: number; topY: number; scale?: number }) {
  const sx = stemX(x, scale);
  return <path className="nt-stroke" d={`M ${round(sx - 4)} ${round(topY + 9)} L ${round(sx + 6)} ${round(topY + 2)}`} strokeWidth={1.2} />;
}

// ---------------------------------------------------------------------------
// Rests
// ---------------------------------------------------------------------------

export type ShortRestValue = "quarter" | "eighth" | "sixteenth" | "thirtysecond";

/** Quarter / eighth / sixteenth rest centred on the rhythm line at (x, y). */
export function RestSymbol({ x, y, value, scale = 1 }: { x: number; y: number; value: ShortRestValue; scale?: number }) {
  const t = `translate(${round(x)} ${round(y)}) scale(${scale})`;
  if (value === "quarter") {
    return <g className="nt-rest" transform={t}>
      <path className="nt-stroke" d="M -2.6 -13 L 3.4 -5.6 L -2.2 0.6 L 3.2 7.2" strokeWidth={2.7} strokeLinejoin="round"
        strokeLinecap="round" fill="none" />
      <path className="nt-stroke" d="M 3.2 7.2 C -2.6 4.4 -5.4 9.4 -0.8 13" strokeWidth={2.1} strokeLinecap="round" fill="none" />
    </g>;
  }
  const hooks = value === "eighth" ? 1 : value === "sixteenth" ? 2 : 3;
  return <g className="nt-rest" transform={t}>
    {Array.from({ length: hooks }, (_, index) => {
      const oy = -7 + index * 6.5;
      const ox = -index * 1.6;
      return <g key={index}>
        <circle className="nt-ink" cx={ox - 2.6} cy={oy + 0.6} r={2.6} />
        <path className="nt-stroke" d={`M ${ox - 2.6} ${oy + 2.4} Q ${ox + 0.6} ${oy + 3} ${ox + 4.6 - index * 0.2} ${oy - 1.4}`}
          strokeWidth={1.5} fill="none" strokeLinecap="round" />
      </g>;
    })}
    <path className="nt-stroke" d={`M 4.6 -8.4 L ${4.6 - (hooks * 6.5 + 3) * 0.33} ${hooks * 6.5 - 3}`} strokeWidth={1.6}
      strokeLinecap="round" />
  </g>;
}

/** A long rest (half note or longer): a thin bracket along the rhythm line with the word "rest". */
export function LongRest({ x1, x2, y, label = "rest", labelSize = TYPE.caption }: { x1: number; x2: number; y: number; label?: string | null; labelSize?: number }) {
  if (x2 - x1 < 6) return null;
  const mid = (x1 + x2) / 2;
  return <g className="nt-long-rest">
    <path className="nt-stroke-muted" d={`M ${round(x1)} ${round(y - 5)} V ${round(y)} H ${round(x2)} V ${round(y - 5)}`}
      fill="none" strokeWidth={1.25} />
    {label && x2 - x1 >= Math.max(36, textWidth(label, labelSize, "lora-italic") + 8) && <text className="nt-muted nt-caption-italic"
      x={round(mid)} y={round(y - 5)} fontSize={round(labelSize)} textAnchor="middle">{label}</text>}
  </g>;
}

/** Whole-bar rest block (an isolated empty bar). */
export function WholeRest({ x, y }: { x: number; y: number }) {
  return <g className="nt-ink nt-whole-rest">
    <path d={`M ${round(x - 11)} ${round(y - 7)} H ${round(x + 11)}`} className="nt-stroke" strokeWidth={1.4} />
    <rect x={round(x - 7)} y={round(y - 7)} width={14} height={6} />
  </g>;
}

/** Multi-bar rest H-bar from x1 to x2 centred on y. */
export function MultiRestBar({ x1, x2, y }: { x1: number; x2: number; y: number }) {
  return <g className="nt-multirest-bar">
    <rect className="nt-ink" x={round(x1)} y={round(y - 4)} width={round(Math.max(0, x2 - x1))} height={8} />
    <path className="nt-stroke" d={`M ${round(x1)} ${round(y - 9)} V ${round(y + 9)} M ${round(x2)} ${round(y - 9)} V ${round(y + 9)}`}
      strokeWidth={2} />
  </g>;
}

// ---------------------------------------------------------------------------
// Other marks
// ---------------------------------------------------------------------------

/** Stacked time signature centred at x, with the two digits around `y`. */
export function TimeSignature({ x, y, beats, unit, size = TYPE.meter }: { x: number; y: number; beats: number; unit: number; size?: number }) {
  return <g className="nt-meter">
    <text className="nt-ink" x={x} y={round(y - 1)} fontSize={size} fontWeight={800} textAnchor="middle">{beats}</text>
    <text className="nt-ink" x={x} y={round(y + size * 0.86)} fontSize={size} fontWeight={800} textAnchor="middle">{unit}</text>
  </g>;
}

/** Tuplet bracket from x1 to x2 at y with its count; `above` opens downward (over the letters). */
export function TupletBracket({ x1, x2, y, count, placement = "above", size = TYPE.tuplet }: {
  x1: number; x2: number; y: number; count: number; placement?: "above" | "below"; size?: number;
}) {
  const center = (x1 + x2) / 2;
  const hook = placement === "above" ? 5 : -5;
  return <g className="nt-tuplet">
    <path className="nt-stroke" d={`M ${round(x1)} ${round(y + hook)} V ${round(y)} H ${round(center - 7)} M ${round(center + 7)} ${round(y)} H ${round(x2)} V ${round(y + hook)}`}
      fill="none" strokeWidth={1} />
    <text className="nt-ink" x={round(center)} y={round(y + 4)} fontSize={round(size)} fontWeight={700} textAnchor="middle">{count}</text>
  </g>;
}

export type { DrumHitKind } from "../score-layout";
import type { DrumHitKind } from "../score-layout";

/** A drum-grid hit at (x, y): filled = drums, cross = cymbals/closed hat, open = open hi-hat, ring = rim/side stick. */
export function DrumHit({ x, y, kind }: { x: number; y: number; kind: DrumHitKind }) {
  if (kind === "cross") {
    return <path className="nt-stroke-pitch nt-hit" d={`M ${round(x - 4.5)} ${round(y - 4.5)} L ${round(x + 4.5)} ${round(y + 4.5)} M ${round(x - 4.5)} ${round(y + 4.5)} L ${round(x + 4.5)} ${round(y - 4.5)}`}
      strokeWidth={2.2} strokeLinecap="round" />;
  }
  if (kind === "open") return <circle className="nt-stroke-pitch nt-hit" cx={x} cy={y} r={4.6} fill="none" strokeWidth={2} />;
  if (kind === "ring") return <circle className="nt-stroke-pitch nt-hit" cx={x} cy={y} r={3.4} fill="none" strokeWidth={1.6} />;
  return <circle className="nt-pitch nt-hit" cx={x} cy={y} r={5} />;
}

/** Metronome mark: a quarter-note symbol followed by "= bpm". `x` is the left edge, `y` the text baseline. */
export function TempoMark({ x, y, bpm, size = TYPE.expression as number }: { x: number; y: number; bpm: number; size?: number }) {
  const k = size / TYPE.expression;
  const headX = x + 5 * k;
  const headY = y - 2 * k;
  return <g className="nt-tempo">
    <Notehead x={headX} y={headY} kind="filled" scale={0.78 * k} />
    <Stem x={headX} headY={headY} topY={y - 17 * k} scale={0.78 * k} />
    <text className="nt-ink" x={round(x + 13 * k)} y={y} fontSize={round(size)} fontWeight={600}>= {Math.round(bpm)}</text>
  </g>;
}

/** Width of a TempoMark at `size`. */
export function tempoMarkWidth(bpm: number, size: number = TYPE.expression): number {
  return 13 * size / TYPE.expression + textWidth(`= ${Math.round(bpm)}`, size, "manrope-600");
}

/** Rehearsal mark: a section name in a rounded box. `x` left edge, `y` baseline. */
export function RehearsalMark({ x, y, text, size = TYPE.marker as number }: { x: number; y: number; text: string; size?: number }) {
  const width = rehearsalMarkWidth(text, size);
  return <g className="nt-rehearsal">
    <rect className="nt-stroke" x={x} y={round(y - size - 2)} width={round(width)} height={round(size + 8)} rx={3}
      fill="none" strokeWidth={1} />
    <text className="nt-ink" x={x + 7} y={y} fontSize={round(size)} fontWeight={700}>{text}</text>
  </g>;
}

/** Width of a RehearsalMark box at `size`. */
export function rehearsalMarkWidth(text: string, size: number = TYPE.marker): number {
  return textWidth(text, size) + 14;
}

/** Wraps children in a standalone, accessible SVG sized in CSS px. */
export function GlyphSvg({ width, height, viewBox, title, className, children }: {
  width: number; height: number; viewBox?: string; title?: string; className?: string; children: ReactNode;
}) {
  return <svg className={`notation-glyph${className ? ` ${className}` : ""}`} xmlns="http://www.w3.org/2000/svg"
    viewBox={viewBox ?? `0 0 ${width} ${height}`} width={width} height={height}
    role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
    {children}
  </svg>;
}

/** Faint time line along the rhythm line, from x1 to x2. */
export function RhythmLine({ x1, x2, y }: { x1: number; x2: number; y: number }) {
  return <path className="nt-guide nt-rhythm-line" d={`M ${round(x1)} ${round(y)} H ${round(x2)}`} strokeWidth={1} />;
}

/** Beat ruler tick on the rhythm line: `major` for beats (with number), minor for "&"/subdivisions. */
export function RulerTick({ x, y, major, label, labelSize = TYPE.beatNumber }: { x: number; y: number; major: boolean; label?: string; labelSize?: number }) {
  return <g className="nt-ruler-tick">
    <path className="nt-barline" d={`M ${round(x)} ${round(y)} V ${round(y + (major ? 6 : 3.5))}`} strokeWidth={major ? 1.25 : 1} />
    {label && <text className="nt-muted" x={round(x)} y={round(y + 6 + labelSize)} fontSize={round(labelSize)} fontWeight={600}
      textAnchor="middle">{label}</text>}
  </g>;
}

/**
 * Simile mark for a chord that repeats the previous chord: play the same letters again (RS18).
 * Centred at (x, y); drawn in the note colour because it stands for the letters.
 */
export function ChordRepeat({ x, y, size = 1 }: { x: number; y: number; size?: number }) {
  const h = 8 * size;
  const w = 5.5 * size;
  return <g className="nt-chord-repeat">
    <path className="nt-stroke-pitch" d={`M ${round(x - w)} ${round(y + h)} L ${round(x + w)} ${round(y - h)}`} strokeWidth={2.6 * size}
      strokeLinecap="round" />
    <circle className="nt-pitch" cx={round(x - w + 0.5)} cy={round(y - h + 3.4 * size)} r={2.3 * size} />
    <circle className="nt-pitch" cx={round(x + w - 0.5)} cy={round(y + h - 3.4 * size)} r={2.3 * size} />
  </g>;
}

/** Small ▲/▼ register marker: the chord's lowest note jumps an octave or more up/down. `x` right edge, `y` centre. */
export function RegisterMark({ x, y, direction }: { x: number; y: number; direction: "up" | "down" }) {
  const d = direction === "up"
    ? `M ${round(x - 7)} ${round(y + 3)} L ${round(x - 3.5)} ${round(y - 3)} L ${round(x)} ${round(y + 3)} Z`
    : `M ${round(x - 7)} ${round(y - 3)} L ${round(x - 3.5)} ${round(y + 3)} L ${round(x)} ${round(y - 3)} Z`;
  return <path className="nt-muted nt-register" d={d} />;
}

/** Lyric syllable centred at x on baseline y. */
export function LyricText({ x, y, text, anchor = "middle" }: { x: number; y: number; text: string; anchor?: "middle" | "start" }) {
  return <text className="nt-ink nt-lyric" x={round(x)} y={round(y)} fontSize={TYPE.lyric} textAnchor={anchor}>{text}</text>;
}

/** Lyric melisma line (held syllable) from x1 to x2 at the lyric baseline y. */
export function LyricExtender({ x1, x2, y }: { x1: number; x2: number; y: number }) {
  if (x2 - x1 < 3) return null;
  return <path className="nt-stroke-muted nt-lyric-line" d={`M ${round(x1)} ${round(y)} H ${round(x2)}`} strokeWidth={1} />;
}

/** Word-continuation hyphen centred at x on lyric baseline y. */
export function LyricHyphen({ x, y }: { x: number; y: number }) {
  return <path className="nt-stroke-muted nt-lyric-hyphen" d={`M ${round(x - 3.5)} ${round(y - 4.5)} H ${round(x + 3.5)}`} strokeWidth={1.4} />;
}
