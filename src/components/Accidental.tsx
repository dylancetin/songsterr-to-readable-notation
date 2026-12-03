/**
 * Sharp and flat glyphs drawn as paths, so the most important mark in a note
 * name never falls back to a system font (Manrope has no ♯/♭).
 *
 * Geometry is defined on a 100-unit em: origin at the letter's baseline, left
 * edge of the glyph at x = 0, y negative upwards. Scale by `size / 100`.
 *
 *  - <AccidentalPath>   — use inside an <svg> (the score, legend snippets).
 *  - <AccidentalIcon>   — standalone inline SVG sized to 1em, `currentColor`;
 *                         use in HTML text (toolbar ♯/♭ control, Range metadata).
 */
import type { SVGProps } from "react";
import type { AccidentalKind } from "./notation/metrics";

export type { AccidentalKind } from "./notation/metrics";
export { accidentalWidth, splitNoteName } from "./notation/metrics";

// Every sub-path winds the same way (clockwise on screen) and is filled with
// `nonzero`, so the stems and beams union into one solid glyph. (With `evenodd`
// the four crossings were knocked out, which rendered as a checkerboard.)
const SHARP_PATH = "M11 -84H18V-2H11Z M26 -88H33V-6H26Z M1 -58L43 -70V-58L1 -46Z M1 -30L43 -42V-30L1 -18Z";
const FLAT_PATH = "M4 -96H11V0H4Z M11 -40C22 -53 40 -51 38 -32C36 -18 23 -8 11 0Z M11 -29C19 -38 30 -38 28.5 -27C27.5 -20 20 -12 11 -6.5Z";

export const ACCIDENTAL_PATHS: Record<AccidentalKind, string> = { sharp: SHARP_PATH, flat: FLAT_PATH };

/** The flat needs even-odd to keep its bowl open; the sharp must be nonzero to stay solid. */
export function accidentalFillRule(kind: AccidentalKind): "evenodd" | "nonzero" {
  return kind === "flat" ? "evenodd" : "nonzero";
}

/** An accidental placed with its left edge at `x` on baseline `y`, for a letter of `size` px. */
export function AccidentalPath({ kind, x, y, size, outline = false, ...rest }: {
  kind: AccidentalKind; x: number; y: number; size: number; outline?: boolean;
} & Omit<SVGProps<SVGPathElement>, "d" | "transform" | "x" | "y">) {
  const scale = size / 100;
  return <path d={ACCIDENTAL_PATHS[kind]} transform={`translate(${x} ${y}) scale(${scale})`}
    fillRule={accidentalFillRule(kind)} className={outline ? "nl-outline" : undefined}
    strokeWidth={outline ? 0.9 / scale : undefined} {...rest} />;
}

/** Standalone accidental sized to the surrounding text (1em tall box), coloured by `currentColor`. */
export function AccidentalIcon({ kind, className, title }: { kind: AccidentalKind; className?: string; title?: string }) {
  return <svg className={`accidental-icon${className ? ` ${className}` : ""}`} viewBox="-2 -100 50 104"
    width="0.5em" height="1.04em" fill="currentColor" role={title ? "img" : undefined}
    aria-label={title} aria-hidden={title ? undefined : true} focusable="false">
    <path d={ACCIDENTAL_PATHS[kind]} fillRule={accidentalFillRule(kind)} />
  </svg>;
}

export function SharpGlyph(props: Omit<Parameters<typeof AccidentalPath>[0], "kind">) {
  return <AccidentalPath kind="sharp" {...props} />;
}

export function FlatGlyph(props: Omit<Parameters<typeof AccidentalPath>[0], "kind">) {
  return <AccidentalPath kind="flat" {...props} />;
}
