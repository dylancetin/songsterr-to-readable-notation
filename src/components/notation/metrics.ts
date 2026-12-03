/**
 * Font metrics and glyph geometry shared by the layout engine (score-layout.ts)
 * and the SVG glyph components. Widths were measured in Chromium with the
 * webfonts the app loads (Manrope, Lora) and are expressed in em.
 */

// Advance widths for ASCII 32..126, hundredths of an em.
const MANROPE_700 = "20,36,47,93,63,90,67,26,45,45,46,57,30,42,30,43,66,44,60,58,61,59,62,53,61,62,34,34,64,75,64,55,91,67,63,74,70,59,52,73,72,28,50,65,53,86,72,75,64,75,66,66,61,72,64,98,66,61,66,42,43,42,68,66,54,58,62,58,62,60,38,62,63,28,29,54,28,90,63,62,62,62,40,54,43,63,55,80,55,56,53,45,30,45,72";
const MANROPE_600 = "20,34,44,93,62,90,66,24,44,44,46,57,29,42,29,42,64,42,59,57,60,58,62,52,60,62,33,33,63,75,63,54,91,66,63,73,69,58,52,72,71,26,49,63,53,85,71,74,63,74,65,64,60,71,63,96,64,59,65,42,42,42,68,66,52,57,61,57,61,60,37,61,62,26,28,52,26,88,62,61,61,61,39,54,42,62,54,79,55,55,53,44,28,44,70";
const LORA_400 = "26,27,35,83,53,87,70,21,31,31,52,53,25,49,25,69,62,36,54,56,54,55,58,46,56,58,25,26,53,53,53,47,80,63,62,70,75,62,55,76,78,34,37,68,58,92,76,79,61,80,63,57,64,75,65,100,65,63,61,36,69,36,82,73,25,52,58,53,60,54,34,55,60,28,26,54,27,89,61,59,60,58,43,46,39,60,51,80,53,53,51,33,23,33,53";
const LORA_ITALIC = "26,27,36,81,53,87,68,20,30,30,51,53,24,48,23,65,60,35,53,55,53,52,55,45,56,55,25,27,53,53,53,47,79,63,62,69,74,62,54,75,77,33,37,67,58,92,76,79,60,79,63,57,64,74,67,99,65,64,61,36,79,36,82,71,24,55,51,47,56,48,33,52,57,32,29,52,28,88,62,52,57,52,46,43,36,59,53,80,55,51,47,33,24,33,53";

function decode(table: string): number[] {
  return table.split(",").map((value) => Number(value) / 100);
}

const tables = {
  "manrope-700": decode(MANROPE_700),
  "manrope-600": decode(MANROPE_600),
  "lora-400": decode(LORA_400),
  "lora-italic": decode(LORA_ITALIC),
} as const;

export type FontKey = keyof typeof tables;

/** Estimated rendered width of `text` in px at `size` px. Non-ASCII falls back to an average glyph. */
export function textWidth(text: string, size: number, font: FontKey = "manrope-700"): number {
  const table = tables[font];
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    width += code >= 32 && code <= 126 ? table[code - 32] ?? 0.6 : 0.6;
  }
  return width * size;
}

/** Cap height of Manrope and Lora as a fraction of the font size. */
export const CAP_HEIGHT = 0.72;

/** Score type sizes at 100 % (px in SVG user units). */
export const TYPE = {
  letter: 19,
  octave: 13,
  graceLetter: 14,
  graceOctave: 10,
  lyric: 15,
  barNumber: 12,
  beatNumber: 11,
  caption: 12,
  marker: 13,
  expression: 13,
  tuplet: 12,
  meter: 15,
  drumCode: 11,
} as const;

/** Accidental glyph box, in em of the letter size. */
export const ACCIDENTAL = {
  sharp: { width: 0.44 },
  flat: { width: 0.4 },
  gapBefore: 0.04,
  gapAfter: 0.05,
} as const;

/** Rhythm glyph geometry (px at 100 %). */
export const RHYTHM = {
  headRx: 6.2,
  headRy: 4.4,
  headAngle: -20,
  wholeRx: 7.6,
  wholeRy: 4.8,
  stemWidth: 1.6,
  stemLength: 30,
  beamThickness: 4,
  beamSpacing: 7,
  flagSpacing: 7,
  dotRadius: 2.2,
  extenderWidth: 3,
} as const;

/** x of a stem attached to a notehead centred at `x` (stems sit on the right of the head). */
export function stemX(x: number, scale = 1): number {
  return x + (RHYTHM.headRx - 0.9) * scale;
}

export type AccidentalKind = "sharp" | "flat";

/** Split a note name like "C♯" / "D♭" / "E" into letter + accidental. */
export function splitNoteName(name: string): { letter: string; accidental: AccidentalKind | null } {
  const letter = name.charAt(0);
  const rest = name.slice(1);
  if (rest === "♯" || rest === "#") return { letter, accidental: "sharp" };
  if (rest === "♭" || rest === "b") return { letter, accidental: "flat" };
  return { letter, accidental: null };
}

/** Advance width of an accidental at letter size `size` (px). */
export function accidentalWidth(kind: AccidentalKind, size: number): number {
  return ACCIDENTAL[kind].width * size;
}

export type NoteLabelStyle = "normal" | "tied" | "grace";

export type NoteLabelMetrics = {
  size: number;
  octaveSize: number;
  width: number;
  letter: { text: string; x: number; width: number };
  accidental: { kind: AccidentalKind; x: number } | null;
  octave: { text: string; x: number; dy: number } | null;
  parens: { open: number; close: number; size: number } | null;
};

/**
 * Exact box of a letter-note label ("C" + ♯ + "4"), x relative to the label's
 * left edge. Shared by layout (widths) and rendering (positions).
 */
export function noteLabelMetrics(name: string, octave: number | null, style: NoteLabelStyle = "normal", scale = 1): NoteLabelMetrics {
  const grace = style === "grace";
  const tiedScale = style === "tied" ? 0.86 : 1;
  const size = (grace ? TYPE.graceLetter : TYPE.letter) * scale * tiedScale;
  const octaveSize = (grace ? TYPE.graceOctave : TYPE.octave) * scale * tiedScale;
  const { letter, accidental } = splitNoteName(name);
  const parenSize = size * 0.92;
  const parenWidth = style === "tied" ? textWidth("(", parenSize, "manrope-600") + size * 0.04 : 0;
  let cursor = parenWidth;
  const letterWidth = textWidth(letter, size);
  const result: NoteLabelMetrics = {
    size, octaveSize, width: 0,
    letter: { text: letter, x: cursor, width: letterWidth },
    accidental: null, octave: null, parens: null,
  };
  cursor += letterWidth;
  if (accidental) {
    cursor += ACCIDENTAL.gapBefore * size;
    result.accidental = { kind: accidental, x: cursor };
    cursor += accidentalWidth(accidental, size) + ACCIDENTAL.gapAfter * size;
  } else cursor += size * 0.03;
  if (octave !== null) {
    const text = String(octave);
    result.octave = { text, x: cursor, dy: size * 0.16 };
    cursor += textWidth(text, octaveSize);
  }
  if (style === "tied") {
    result.parens = { open: 0, close: cursor + size * 0.04, size: parenSize };
    cursor += parenWidth;
  }
  result.width = cursor;
  return result;
}

/** Helper text sizes (SVG units) for a system drawn at `renderScale` CSS px per unit. */
export type TextSizes = {
  /** Factor applied to helper text (≥ 1); layout uses it for header and beat-number rows. */
  scale: number;
  beatNumber: number;
  barNumber: number;
  caption: number;
  gutter: number;
  drumCode: number;
  expression: number;
  marker: number;
  tuplet: number;
};

/**
 * Smallest rendered size of helper text in CSS px (RS14, RV20): when the score is drawn
 * small (note size 75 %, or a line shrunk to fit), beat numbers, bar numbers, captions and
 * gutter labels are drawn larger in SVG units so they never fall below these sizes.
 * Note letters and lyrics follow the chosen note size.
 */
export const MIN_TEXT_PX = { beatNumber: 11, label: 12 } as const;

export function textSizes(renderScale: number, floor = 1): TextSizes {
  const safe = Number.isFinite(renderScale) && renderScale > 0 ? renderScale : 1;
  const at = (size: number, min: number) => Math.max(size, min * floor / safe);
  const beatNumber = at(TYPE.beatNumber, MIN_TEXT_PX.beatNumber);
  return {
    scale: beatNumber / TYPE.beatNumber,
    beatNumber,
    barNumber: at(TYPE.barNumber, MIN_TEXT_PX.label),
    caption: at(TYPE.caption, MIN_TEXT_PX.label),
    gutter: at(12, MIN_TEXT_PX.label),
    drumCode: at(TYPE.drumCode, MIN_TEXT_PX.label),
    expression: at(TYPE.expression, MIN_TEXT_PX.label),
    marker: at(TYPE.marker, MIN_TEXT_PX.label),
    tuplet: at(TYPE.tuplet, MIN_TEXT_PX.beatNumber),
  };
}
