/**
 * Pure layout engine for the letter-note score.
 *
 * Pipeline (all functions are pure and unit-tested in score-layout.test.ts):
 *   computeTrackPlan  — per-track decisions: contour vs chord lanes, drum rows, gutter.
 *   layoutMeasure     — beat-true horizontal spacing of one bar (S2).
 *   buildCells        — bars + collapsed multi-bar rests (S3), tempo marks.
 *   layoutSystems     — section-aware, balanced line breaking (rows may be drawn down to
 *                       MIN_FIT_SCALE to keep bars together), splitting of bars wider than
 *                       the sheet, justification via fillRow, which evens beats first.
 *   layoutLanes       — vertical geometry of one system; contour by letter-name step (RS4).
 *   octaveGuides      — "C4 ↑" guide lines, broken around letters (RS3).
 *   layoutLyrics      — syllables, hyphens and melisma lines of one lane (S8).
 *   describeMeasure   — one spoken sentence per bar for assistive tech (S7).
 *
 * Time is measured in quarter notes from the start of the bar (whole = 4).
 */
import { noteLabel, noteParts } from "../shared/model";
import type { AccidentalStyle, Beat, Lyric, Measure, ScoreNote, ScoreTrack } from "../shared/model";
import { CAP_HEIGHT, RHYTHM, TYPE, noteLabelMetrics, textWidth } from "./notation/metrics";

const epsilon = 0.00001;

// ---------------------------------------------------------------------------
// Basic rhythm helpers
// ---------------------------------------------------------------------------

export type Rhythm = { kind: "whole" } | { kind: "half" } | { kind: "stem"; flags: number };

export function rhythmFor(denominator: number): Rhythm {
  if (denominator <= 1) return { kind: "whole" };
  if (denominator <= 2) return { kind: "half" };
  return { kind: "stem", flags: Math.max(0, Math.ceil(Math.log2(denominator)) - 2) };
}

export function measureDuration(measure: Measure): number {
  return 4 * measure.timeSignature.beats / measure.timeSignature.unit;
}

/** True for 6/8, 9/8, 12/8 … where the felt beat is a dotted quarter. */
export function isCompound(measure: Pick<Measure, "timeSignature">): boolean {
  const { beats, unit } = measure.timeSignature;
  return beats > 3 && beats % 3 === 0 && unit >= 8;
}

/** Length of one counted beat (a "slot") in quarter notes. */
export function beatLength(measure: Pick<Measure, "timeSignature">): number {
  return isCompound(measure) ? 12 / measure.timeSignature.unit : 4 / measure.timeSignature.unit;
}

export function sortedNotes(beat: Beat): ScoreNote[] {
  return beat.kind === "notes" ? [...beat.notes].sort((a, b) => b.midi - a.midi) : [];
}

export function pitchLabel(note: ScoreNote, transpose: number, accidentalStyle: AccidentalStyle): string {
  return note.kind === "pitch" ? noteLabel(note.midi + transpose, accidentalStyle) : note.label;
}

/** Spoken pitch name with words for accidentals: "C sharp 4". */
export function spokenPitch(midi: number, accidentalStyle: AccidentalStyle): string {
  const { name, octave } = noteParts(midi, accidentalStyle);
  const letter = name.charAt(0);
  const accidental = name.includes("♯") ? " sharp" : name.includes("♭") ? " flat" : "";
  return `${letter}${accidental} ${octave}`;
}

// ---------------------------------------------------------------------------
// Spacing configuration
// ---------------------------------------------------------------------------

export type Density = "regular" | "compact";

export const SPACING = {
  regular: { beatMin: 64, pad: 14, lead: 14, endPad: 8, meter: 24, repeat: 16, multiRest: 210, fullRest: 150, graceGap: 4 },
  compact: { beatMin: 42, pad: 8, lead: 8, endPad: 5, meter: 20, repeat: 12, multiRest: 136, fullRest: 108, graceGap: 3 },
} as const;

export type SpacingConfig = (typeof SPACING)[Density];

/**
 * When a bar cannot keep equal beats on one line, no beat may be narrower than
 * this fraction of the widest (RS5): the ruler stays readable as "beats".
 */
export const MIN_BEAT_RATIO = 0.7;

/** Width reserved for a repeated chord drawn as a simile mark instead of letters (RS18). */
export const CHORD_REPEAT_WIDTH = 22;

/**
 * `repeat`: this chord is the same as the previous chord in the bar and is drawn
 * as a simile mark; `labelWidth` is always the width of the full letters.
 */
export type PlacedBeat = { beat: Beat; x: number; labelWidth: number; notes: ScoreNote[]; voiceIndex: number; repeat: boolean };

export type Slot = { start: number; duration: number; x: number; width: number };

export type MeasureLayout = {
  measure: Measure;
  width: number;
  contentStart: number;
  contentEnd: number;
  showMeter: boolean;
  showFeel: boolean;
  slots: Slot[];
  positions: { time: number; x: number }[];
  voices: { beats: PlacedBeat[]; fullRest: boolean }[];
  /** Every voice is a whole-bar rest. */
  fullRest: boolean;
  /** Time window of the bar drawn by this layout (a split bar draws part of it). */
  window: { start: number; end: number };
  segment: { index: number; count: number };
  /** Notes that started in an earlier segment and are still sounding at `window.start`. */
  carryIn: PlacedBeat[];
};

export type LayoutOptions = {
  transpose: number;
  accidentalStyle: AccidentalStyle;
  showLyrics?: boolean;
  density?: Density;
  percussion?: boolean;
};

/** Width of the pitch label(s) of a beat, exactly as NoteLabel draws them. */
export function beatLabelWidth(beat: Beat, transpose: number, accidentalStyle: AccidentalStyle, percussion = false): number {
  if (beat.kind === "rest") return 18;
  if (percussion) return 12;
  const width = Math.max(12, ...beat.notes.map((note) => {
    if (note.kind === "percussion") return textWidth(note.label, TYPE.letter * 0.85, "manrope-600");
    const { name, octave } = noteParts(note.midi + transpose, accidentalStyle);
    return noteLabelMetrics(name, octave, beat.grace ? "grace" : note.tie ? "tied" : "normal").width;
  }));
  // Augmentation dots sit to the right of the notehead; keep them inside the label's box.
  return Math.max(width, dotsWidth(beat));
}

function dotsWidth(beat: Beat): number {
  return beat.dots ? 2 * (12.5 + RHYTHM.dotRadius + (beat.dots - 1) * 6 + 2) : 0;
}

/**
 * Chords (2+ notes) that repeat the previous chord of the same voice in the bar, with no
 * held notes: drawn as a simile mark instead of spelling every letter again (RS18).
 */
export function chordRepeatIds(beats: Beat[]): Set<string> {
  const repeats = new Set<string>();
  let previous: string | null = null;
  for (const beat of beats) {
    if (beat.grace) continue;
    if (beat.kind !== "notes") continue;
    const key = beat.notes.map((note) => `${note.kind}:${note.midi}`).sort().join(",");
    if (beat.notes.length >= 2 && key === previous && !beat.notes.some((note) => note.tie)) repeats.add(beat.id);
    previous = key;
  }
  return repeats;
}

export function lyricText(beat: Beat): string | null {
  return beat.kind === "notes" && beat.lyric?.kind === "syllable" ? beat.lyric.text : null;
}

/** Horizontal room a lyric syllable needs (text plus its hyphen). */
export function lyricWidth(lyric: Lyric | null): number {
  if (!lyric || lyric.kind === "hold") return 0;
  return textWidth(lyric.text, TYPE.lyric, "lora-400") + (lyric.hyphen ? 12 : 2);
}

/** Smallest common level L with Σ max(value, L) · weight = target (values above L keep their value). */
function weightedLevel(values: number[], weights: number[], target: number): number {
  let low = 0;
  let high = Math.max(...values, target);
  for (let step = 0; step < 50; step++) {
    const mid = (low + high) / 2;
    const total = values.reduce((sum, value, index) => sum + Math.max(value, mid) * (weights[index] ?? 0), 0);
    if (total > target) high = mid; else low = mid;
  }
  return low;
}

/** Natural slot widths: the narrowest the bar can be, with no beat below MIN_BEAT_RATIO of the widest. */
function flooredBeats(perBeat: number[], weights: number[]): number[] {
  const floor = MIN_BEAT_RATIO * Math.max(...perBeat);
  return perBeat.map((value, index) => Math.max(value, floor) * (weights[index] ?? 0));
}

/**
 * Beat-true horizontal layout of one bar at its natural (narrowest readable) width. Beats
 * that need more room for labels or lyrics are wider, but never more than 1 / MIN_BEAT_RATIO
 * of the narrowest; when a line is justified, `fillRow` spends the extra width evening the
 * beats out first, so the ruler is even whenever the line has room (RS5).
 */
export function layoutMeasure({
  measure, previous, transpose, accidentalStyle, showLyrics = true, density = "regular", percussion = false,
}: LayoutOptions & { measure: Measure; previous?: Measure }): MeasureLayout {
  const sp = SPACING[density];
  const duration = measureDuration(measure);
  const slotLength = beatLength(measure);
  const showMeter = !previous || previous.timeSignature.beats !== measure.timeSignature.beats
    || previous.timeSignature.unit !== measure.timeSignature.unit;
  const showFeel = measure.tripletFeel !== null && (!previous || previous.tripletFeel !== measure.tripletFeel);

  const allBeats = measure.voices.flatMap((voice) => voice.beats);
  const repeats = percussion ? new Set<string>() : new Set(measure.voices.flatMap((voice) => [...chordRepeatIds(voice.beats)]));
  const labelOf = (beat: Beat) => beatLabelWidth(beat, transpose, accidentalStyle, percussion);
  // Room a beat's label takes on the line (a repeated chord only needs its simile mark).
  const drawnLabel = (beat: Beat) => repeats.has(beat.id) ? Math.max(CHORD_REPEAT_WIDTH, dotsWidth(beat)) : labelOf(beat);
  const widthOf = (beat: Beat) => Math.max(drawnLabel(beat),
    showLyrics && beat.kind === "notes" && !percussion ? lyricWidth(beat.lyric) : 0);

  const onsets = [...new Set([0, ...allBeats.filter((beat) => !beat.grace).map((beat) => beat.start)])]
    .filter((time) => time < duration - epsilon || time === 0).sort((a, b) => a - b);
  const advance = new Map<number, number>();
  const labelAt = new Map<number, number>();
  const graceSpace = new Map<number, number>();
  for (const time of onsets) {
    const at = allBeats.filter((beat) => Math.abs(beat.start - time) < epsilon);
    const main = at.filter((beat) => !beat.grace);
    labelAt.set(time, Math.max(12, ...main.map(drawnLabel)));
    advance.set(time, Math.max(12, ...main.map(widthOf)) + sp.pad);
    const graceByVoice = measure.voices.map((voice) => voice.beats
      .filter((beat) => beat.grace && Math.abs(beat.start - time) < epsilon)
      .reduce((sum, beat) => sum + labelOf(beat) + sp.graceGap, 0));
    graceSpace.set(time, Math.max(0, ...graceByVoice));
  }

  const slotCount = Math.max(1, Math.ceil(duration / slotLength - epsilon));
  const slotSpans = Array.from({ length: slotCount }, (_, index) => {
    const start = index * slotLength;
    return { start, duration: Math.min(slotLength, duration - start) };
  });
  // Start every beat at the minimum, then widen the beats an interval covers until each
  // onset has room for its label (widths only grow, so one pass satisfies every pair).
  let widths = slotSpans.map((slot) => sp.beatMin * slot.duration / slotLength);
  const offsetAt = (time: number) => {
    let x = 0;
    for (const [index, slot] of slotSpans.entries()) {
      if (time >= slot.start + slot.duration - epsilon) { x += widths[index] ?? 0; continue; }
      x += Math.max(0, time - slot.start) / slot.duration * (widths[index] ?? 0);
      break;
    }
    return x;
  };
  for (const [onsetIndex, time] of onsets.entries()) {
    const next = onsets[onsetIndex + 1] ?? duration;
    const room = (advance.get(time) ?? 0) + (graceSpace.get(next) ?? 0);
    const distance = offsetAt(next) - offsetAt(time);
    if (distance >= room - 0.01 || next <= time) continue;
    const factor = room / Math.max(0.01, distance);
    widths = widths.map((width, index) => {
      const slot = slotSpans[index]!;
      const overlaps = slot.start < next - epsilon && slot.start + slot.duration > time + epsilon;
      return overlaps ? width * factor : width;
    });
  }

  const firstHalf = (labelAt.get(0) ?? 12) / 2;
  const prefix = (showMeter ? sp.meter : 0) + (measure.repeatStart ? sp.repeat : 0);
  const contentStart = prefix + Math.max(sp.lead, firstHalf + 6) + (graceSpace.get(0) ?? 0);
  const tail = sp.endPad + (measure.repeatCount > 0 ? sp.repeat : 0);
  const weights = slotSpans.map((slot) => slot.duration / slotLength);
  widths = flooredBeats(widths.map((width, index) => width / (weights[index] || 1)), weights);

  let fullRest = measure.voices.every((voice) => isFullRest(voice.beats, duration));
  if (fullRest) {
    const target = sp.fullRest + prefix;
    const total = target - contentStart - sp.endPad;
    const sum = widths.reduce((a, b) => a + b, 0);
    for (let index = 0; index < widths.length; index++) widths[index] = (widths[index] ?? 0) * total / sum;
  }
  let cursor = contentStart;
  const slots: Slot[] = slotSpans.map((slot, index) => {
    const placed = { start: slot.start, duration: slot.duration, x: cursor, width: widths[index] ?? 0 };
    cursor += placed.width;
    return placed;
  });
  const contentEnd = cursor;
  const width = contentEnd + tail;
  const base: MeasureLayout = {
    measure, width, contentStart, contentEnd, showMeter, showFeel, slots, positions: [], voices: [], fullRest,
    window: { start: 0, end: duration }, segment: { index: 0, count: 1 }, carryIn: [],
  };
  base.positions = onsets.map((time) => ({ time, x: xAtTime(base, time) }));
  base.voices = measure.voices.map((voice, voiceIndex) => {
    const beats = voice.beats.map((beat): PlacedBeat => ({
      beat, x: xAtTime(base, beat.start), labelWidth: labelOf(beat), notes: sortedNotes(beat), voiceIndex, repeat: repeats.has(beat.id),
    }));
    // Grace notes sit to the left of their main note, in order.
    const starts = [...new Set(beats.filter((placed) => placed.beat.grace).map((placed) => placed.beat.start))];
    for (const start of starts) {
      const graces = beats.filter((placed) => placed.beat.grace && Math.abs(placed.beat.start - start) < epsilon);
      let edge = xAtTime(base, start) - (labelAt.get(start) ?? 12) / 2 - sp.graceGap;
      for (const placed of [...graces].reverse()) {
        placed.x = edge - placed.labelWidth / 2;
        edge -= placed.labelWidth + sp.graceGap;
      }
    }
    return { beats, fullRest: isFullRest(voice.beats, duration) };
  });
  fullRest = base.voices.every((voice) => voice.fullRest);
  base.fullRest = fullRest;
  return base;
}

function isFullRest(beats: Beat[], duration: number): boolean {
  if (beats.length === 0) return true;
  return beats.every((beat) => beat.kind === "rest") && beats.reduce((sum, beat) => sum + beat.duration, 0) >= duration - epsilon
    && beats.length === 1;
}

/** x of a time inside the bar (linear within each beat slot). */
export function xAtTime(layout: Pick<MeasureLayout, "slots" | "contentStart" | "contentEnd">, time: number): number {
  const first = layout.slots[0];
  if (!first) return layout.contentStart;
  if (time <= first.start + epsilon) return first.x;
  for (const slot of layout.slots) {
    if (time <= slot.start + slot.duration + epsilon) {
      return slot.x + Math.max(0, time - slot.start) / slot.duration * slot.width;
    }
  }
  return layout.contentEnd;
}

/**
 * Re-lay a bar with new slot widths, moving every beat with its onset (grace notes keep their
 * offset before the main note). `contentStart` may change too (split-bar segments).
 */
export function respaceMeasure(layout: MeasureLayout, slotWidths: number[], contentStart = layout.contentStart): MeasureLayout {
  let cursor = contentStart;
  const slots = layout.slots.map((slot, index) => {
    const placed = { ...slot, x: cursor, width: slotWidths[index] ?? slot.width };
    cursor += placed.width;
    return placed;
  });
  const next = { slots, contentStart, contentEnd: cursor };
  const move = (placed: PlacedBeat) => ({ ...placed, x: placed.x - xAtTime(layout, placed.beat.start) + xAtTime(next, placed.beat.start) });
  return {
    ...layout, ...next,
    width: cursor + layout.width - layout.contentEnd,
    positions: layout.positions.map((position) => ({ ...position, x: xAtTime(next, position.time) })),
    voices: layout.voices.map((voice) => ({ ...voice, beats: voice.beats.map(move) })),
    carryIn: layout.carryIn,
  };
}

/** Widen a bar to `width`, evening out its beats first (narrow beats grow before wide ones). */
export function stretchMeasure(layout: MeasureLayout, width: number): MeasureLayout {
  if (Math.abs(width - layout.width) < 0.01) return layout;
  const length = beatLength(layout.measure);
  const weights = layout.slots.map((slot) => slot.duration / length);
  const perBeat = layout.slots.map((slot, index) => slot.width / (weights[index] || 1));
  const level = weightedLevel(perBeat, weights, layout.contentEnd - layout.contentStart + width - layout.width);
  return respaceMeasure(layout, perBeat.map((value, index) => Math.max(value, level) * (weights[index] ?? 0)));
}

// ---------------------------------------------------------------------------
// Beams and tuplets
// ---------------------------------------------------------------------------

export function beamGroups(beats: PlacedBeat[], measure: Measure): PlacedBeat[][] {
  const groupDuration = beatLength(measure);
  const groups: PlacedBeat[][] = [];
  let group: PlacedBeat[] = [];
  let explicit = false;
  function flush() {
    if (group.length > 1) groups.push(group);
    group = [];
    explicit = false;
  }
  for (const placed of beats) {
    const { beat } = placed;
    const rhythm = rhythmFor(beat.denominator);
    if (beat.kind === "rest" || beat.grace || rhythm.kind !== "stem" || rhythm.flags === 0) {
      flush();
      continue;
    }
    const previous = group[group.length - 1];
    const crossesBeat = previous && Math.floor((previous.beat.start + epsilon) / groupDuration)
      !== Math.floor((beat.start + epsilon) / groupDuration);
    const hasGap = previous && Math.abs(previous.beat.start + previous.beat.duration - beat.start) > epsilon;
    if (beat.beamStart || hasGap || (!explicit && crossesBeat)) flush();
    if (beat.beamStart) explicit = true;
    group.push(placed);
    if (beat.beamStop) flush();
  }
  flush();
  return groups;
}

export function tupletGroups(beats: PlacedBeat[]): { count: number; beats: PlacedBeat[] }[] {
  const groups: ReturnType<typeof tupletGroups> = [];
  let group: PlacedBeat[] = [];
  let count = 0;
  let explicit = false;
  function flush() {
    if (group.length) {
      if (explicit) groups.push({ count, beats: group });
      else {
        const unit = Math.min(...group.map((placed) => 4 / placed.beat.denominator));
        const minimumSpan = count * unit;
        let span = minimumSpan;
        let writtenDuration = 0;
        let inferred: PlacedBeat[] = [];
        for (const placed of group) {
          inferred.push(placed);
          writtenDuration += 4 / placed.beat.denominator * (2 - 2 ** -placed.beat.dots);
          while (writtenDuration > span * (1 + epsilon)) span *= 2;
          if (writtenDuration >= span * (1 - epsilon)) {
            groups.push({ count, beats: inferred });
            inferred = [];
            writtenDuration = 0;
            span = minimumSpan;
          }
        }
        if (inferred.length) groups.push({ count, beats: inferred });
      }
    }
    group = [];
    explicit = false;
  }
  for (const placed of beats) {
    const value = placed.beat.tuplet;
    const previous = group[group.length - 1];
    if (value === null || value <= 1 || placed.beat.grace) {
      flush();
      count = 0;
      continue;
    }
    if (value !== count || placed.beat.tupletStart || (previous
      && Math.abs(previous.beat.start + previous.beat.duration - placed.beat.start) > epsilon)) flush();
    count = value;
    explicit ||= placed.beat.tupletStart || placed.beat.tupletStop;
    group.push(placed);
    if (placed.beat.tupletStop) flush();
  }
  flush();
  return groups;
}

// ---------------------------------------------------------------------------
// Ties
// ---------------------------------------------------------------------------

type TieEndpoint = { measureIndex: number; voiceIndex: number; beatId: string; noteIndex: number };
export type TieLink = { from: TieEndpoint; to: TieEndpoint };

export function tieLinks(track: Pick<ScoreTrack, "measures">): TieLink[] {
  const links: TieLink[] = [];
  const previous = new Map<number, { measure: Measure; beat: Beat }>();
  for (const measure of track.measures) {
    for (const [voiceIndex, voice] of measure.voices.entries()) {
      for (const beat of voice.beats) {
        if (beat.grace) continue;
        const source = previous.get(voiceIndex);
        if (source && beat.kind === "notes" && source.beat.kind === "notes") {
          const adjacent = source.measure.index === measure.index
            ? Math.abs(source.beat.start + source.beat.duration - beat.start) < epsilon
            : measure.index === source.measure.index + 1 && beat.start < epsilon
              && Math.abs(source.beat.start + source.beat.duration - measureDuration(source.measure)) < epsilon;
          if (adjacent) {
            const sourceNotes = sortedNotes(source.beat);
            for (const [noteIndex, note] of sortedNotes(beat).entries()) {
              if (!note.tie) continue;
              const sourceIndex = sourceNotes.findIndex((candidate) => candidate.kind === note.kind && candidate.midi === note.midi);
              if (sourceIndex >= 0) links.push({
                from: { measureIndex: source.measure.index, voiceIndex, beatId: source.beat.id, noteIndex: sourceIndex },
                to: { measureIndex: measure.index, voiceIndex, beatId: beat.id, noteIndex },
              });
            }
          }
        }
        previous.set(voiceIndex, { measure, beat });
      }
      if (!voice.beats.some((beat) => !beat.grace)) previous.delete(voiceIndex);
    }
    for (const voiceIndex of previous.keys()) {
      if (voiceIndex >= measure.voices.length) previous.delete(voiceIndex);
    }
  }
  return links;
}

export type TieInfo = {
  /** `${beatId}:${noteIndex}` of notes that continue a previous note. */
  tiedTo: Set<string>;
  /** Beats whose every note continues a previous note (no new attack). */
  continuation: Set<string>;
  /** Beats with at least one note tied into a later beat. */
  tiesForward: Set<string>;
  /** Continuation beat id → id of the beat whose attack it holds (follows chains of ties). */
  origin: Map<string, string>;
};

export function tieInfo(track: Pick<ScoreTrack, "measures">): TieInfo {
  const links = tieLinks(track);
  const tiedTo = new Set(links.map((link) => `${link.to.beatId}:${link.to.noteIndex}`));
  const tiesForward = new Set(links.map((link) => link.from.beatId));
  const continuation = new Set<string>();
  for (const measure of track.measures) for (const voice of measure.voices) for (const beat of voice.beats) {
    if (beat.kind !== "notes" || beat.grace) continue;
    if (sortedNotes(beat).every((_, index) => tiedTo.has(`${beat.id}:${index}`))) continuation.add(beat.id);
  }
  const source = new Map<string, string>();
  for (const link of links) if (!source.has(link.to.beatId)) source.set(link.to.beatId, link.from.beatId);
  const origin = new Map<string, string>();
  for (const id of continuation) {
    let current = source.get(id);
    const seen = new Set([id]);
    while (current && continuation.has(current) && !seen.has(current)) {
      seen.add(current);
      current = source.get(current);
    }
    if (current) origin.set(id, current);
  }
  return { tiedTo, continuation, tiesForward, origin };
}

/**
 * Chord lanes: beats whose lowest note jumps an octave or more from the previous chord or
 * note of the same voice get a ▲/▼ register marker (RS18 / S6.3).
 */
export function registerJumps(track: Pick<ScoreTrack, "measures">, plan: TrackPlan): Map<string, "up" | "down"> {
  const jumps = new Map<string, "up" | "down">();
  if (plan.percussion) return jumps;
  plan.voices.forEach((voicePlan, voiceIndex) => {
    if (voicePlan.kind !== "chord") return;
    let previous: number | null = null;
    for (const measure of track.measures) {
      for (const beat of measure.voices[voiceIndex]?.beats ?? []) {
        if (beat.kind !== "notes" || beat.grace) continue;
        const pitches = beat.notes.filter((note) => note.kind === "pitch").map((note) => note.midi);
        if (!pitches.length) continue;
        const lowest = Math.min(...pitches);
        if (previous !== null && Math.abs(lowest - previous) >= 12) jumps.set(beat.id, lowest > previous ? "up" : "down");
        previous = lowest;
      }
    }
  });
  return jumps;
}

// ---------------------------------------------------------------------------
// Track plan: lanes, drum rows, gutter
// ---------------------------------------------------------------------------

export type DrumHitKind = "filled" | "cross" | "open" | "ring";
export type DrumRow = { midi: number; code: string; name: string; kind: DrumHitKind; order: number };

const DRUMS: Record<number, [code: string, name: string, kind: DrumHitKind, order: number]> = {
  35: ["BD", "bass drum", "filled", 95], 36: ["BD", "bass drum", "filled", 95],
  37: ["RS", "side stick", "ring", 72], 38: ["SN", "snare", "filled", 70], 39: ["CL", "hand clap", "filled", 66],
  40: ["SN", "snare", "filled", 70], 41: ["FT", "low floor tom", "filled", 62], 42: ["HH", "hi-hat", "cross", 20],
  43: ["FT", "floor tom", "filled", 61], 44: ["HP", "hi-hat pedal", "cross", 98], 45: ["LT", "low tom", "filled", 58],
  46: ["HO", "open hi-hat", "open", 21], 47: ["MT", "mid tom", "filled", 56], 48: ["HT", "high tom", "filled", 54],
  49: ["CR", "crash", "cross", 10], 50: ["HT", "high tom", "filled", 53], 51: ["RD", "ride", "cross", 14],
  52: ["CH", "china", "cross", 11], 53: ["RB", "ride bell", "open", 15], 54: ["TB", "tambourine", "cross", 30],
  55: ["SP", "splash", "cross", 12], 56: ["CB", "cowbell", "filled", 32], 57: ["CR", "crash", "cross", 10],
  59: ["RD", "ride", "cross", 14], 69: ["CA", "cabasa", "cross", 34], 70: ["MR", "maracas", "cross", 34],
  75: ["CV", "claves", "filled", 36], 76: ["WB", "high woodblock", "filled", 37], 77: ["WL", "low woodblock", "filled", 38],
  80: ["TR", "mute triangle", "ring", 33], 81: ["TR", "open triangle", "open", 33], 82: ["SK", "shaker", "cross", 34],
  83: ["JB", "jingle bell", "cross", 31],
};

function drumRowFor(note: ScoreNote): DrumRow {
  const known = DRUMS[note.midi];
  const label = note.kind === "percussion" ? note.label : `Percussion ${note.midi}`;
  if (known) return { midi: note.midi, code: known[0], name: known[1], kind: known[2], order: known[3] };
  const consonants = label.replace(/[^A-Za-z]/g, "").replace(/[aeiou]/gi, "").toUpperCase();
  return { midi: note.midi, code: (consonants.slice(0, 2) || label.slice(0, 2).toUpperCase()), name: label.toLowerCase(), kind: "filled", order: 40 };
}

export type VoicePlan = { kind: "contour"; low: number; high: number } | { kind: "chord" };

export type TrackPlan = {
  percussion: boolean;
  voices: VoicePlan[];
  drumRows: DrumRow[];
  /** Left gutter (octave labels, drum codes, voice numbers), px. */
  gutter: number;
};

export function computeTrackPlan(track: Pick<ScoreTrack, "measures" | "isPercussion">, transpose: number): TrackPlan {
  const voiceCount = Math.max(1, ...track.measures.map((measure) => measure.voices.length));
  if (track.isPercussion) {
    const rows = new Map<number, DrumRow>();
    for (const measure of track.measures) for (const voice of measure.voices) for (const beat of voice.beats) {
      if (beat.kind === "notes") for (const note of beat.notes) if (!rows.has(note.midi)) rows.set(note.midi, drumRowFor(note));
    }
    const drumRows = [...rows.values()].sort((a, b) => a.order - b.order || b.midi - a.midi);
    // Disambiguate duplicate codes (e.g. two floor toms).
    const seen = new Map<string, number>();
    for (const row of drumRows) {
      const count = (seen.get(row.code) ?? 0) + 1;
      seen.set(row.code, count);
      if (count > 1) row.code = `${row.code.slice(0, 1)}${count}`;
    }
    return { percussion: true, voices: [{ kind: "chord" }], drumRows, gutter: 30 };
  }
  const voices: VoicePlan[] = Array.from({ length: voiceCount }, (_, voiceIndex) => {
    let chord = false;
    let low = Infinity;
    let high = -Infinity;
    for (const measure of track.measures) {
      for (const beat of measure.voices[voiceIndex]?.beats ?? []) {
        if (beat.kind !== "notes") continue;
        if (!beat.grace && beat.notes.length > 1) chord = true;
        for (const note of beat.notes) {
          if (note.kind !== "pitch") { chord = true; continue; }
          low = Math.min(low, note.midi + transpose);
          high = Math.max(high, note.midi + transpose);
        }
      }
    }
    if (chord) return { kind: "chord" };
    if (!Number.isFinite(low)) return { kind: "contour", low: 60, high: 60 };
    return { kind: "contour", low, high };
  });
  const hasGuides = voices.some((voice) => voice.kind === "contour" && octaveBoundaries(voice.low, voice.high).length > 0);
  // Room for the "C4 ↑" octave label (12 px) or voice numbers.
  const gutter = Math.max(hasGuides ? 30 : 0, voiceCount > 1 ? 18 : 0, 4);
  return { percussion: false, voices, drumRows: [], gutter };
}

/** Pitches of C (as midi) whose B/C boundary falls strictly inside [low, high]. */
export function octaveBoundaries(low: number, high: number): number[] {
  const result: number[] = [];
  for (let midi = Math.ceil((low + 1) / 12) * 12; midi <= high; midi += 12) result.push(midi);
  return result;
}

// ---------------------------------------------------------------------------
// Cells: bars, split bars and multi-bar rests
// ---------------------------------------------------------------------------

export type CellHeader = {
  marker: string | null;
  feel: string | null;
  tempo: number | null;
  endings: number[];
  repeatCount: number;
};

export type BarCell = {
  kind: "bar";
  key: string;
  first: number;
  last: number;
  layout: MeasureLayout;
  header: CellHeader;
};

export type MultiRestCell = {
  kind: "multirest";
  key: string;
  first: number;
  last: number;
  measures: Measure[];
  width: number;
  contentStart: number;
  contentEnd: number;
  showMeter: boolean;
  header: CellHeader;
};

export type ScoreCell = BarCell | MultiRestCell;

export function cellWidth(cell: ScoreCell): number {
  return cell.kind === "bar" ? cell.layout.width : cell.width;
}

export function feelLabel(feel: string | null): string | null {
  if (!feel) return null;
  return feel === "8th" ? "Swing eighths" : feel === "16th" ? "Swing sixteenths" : feel === "off" ? "Straight" : feel;
}

/**
 * Tempo marks worth printing: changes of at least `threshold` bpm from the last
 * printed tempo (small transcription drifts are skipped; playback still follows them).
 * Returns measure index → bpm. The opening tempo is shown in the page metadata.
 */
export function tempoMarks(track: Pick<ScoreTrack, "tempos">, threshold = 3): Map<number, number> {
  const marks = new Map<number, number>();
  const sorted = [...track.tempos].sort((a, b) => a.measure - b.measure || a.position - b.position);
  let shown = sorted[0]?.bpm ?? null;
  for (const tempo of sorted.slice(1)) {
    if (shown === null || Math.abs(tempo.bpm - shown) >= threshold) {
      marks.set(tempo.measure, tempo.bpm);
      shown = tempo.bpm;
    }
  }
  return marks;
}

export function buildCells({
  track, transpose, accidentalStyle, showLyrics = true, density = "regular", collapseRests = true,
}: LayoutOptions & {
  track: Pick<ScoreTrack, "measures" | "tempos" | "isPercussion">;
  collapseRests?: boolean;
}): ScoreCell[] {
  const sp = SPACING[density];
  const tempos = tempoMarks(track);
  const layouts = track.measures.map((measure, index) => layoutMeasure({
    measure, previous: track.measures[index - 1], transpose, accidentalStyle, showLyrics, density,
    percussion: track.isPercussion,
  }));
  const headerOf = (layout: MeasureLayout): CellHeader => ({
    marker: layout.measure.marker,
    feel: layout.showFeel ? feelLabel(layout.measure.tripletFeel) : null,
    tempo: tempos.get(layout.measure.index) ?? null,
    endings: layout.measure.alternateEndings,
    repeatCount: layout.measure.repeatCount,
  });
  const cells: ScoreCell[] = [];
  let run: MeasureLayout[] = [];
  const flush = () => {
    if (run.length >= 2) {
      const first = run[0]!;
      const last = run[run.length - 1]!;
      const showMeter = first.showMeter;
      const contentStart = (showMeter ? sp.meter : 0) + sp.lead;
      const width = sp.multiRest + (showMeter ? sp.meter : 0);
      cells.push({
        kind: "multirest", key: `r${first.measure.number}`, first: first.measure.number, last: last.measure.number,
        measures: run.map((layout) => layout.measure), width, contentStart, contentEnd: width - sp.endPad - 4,
        showMeter, header: { ...headerOf(first), endings: [], repeatCount: 0 },
      });
    } else {
      for (const layout of run) cells.push({ kind: "bar", key: `m${layout.measure.number}`, first: layout.measure.number, last: layout.measure.number, layout, header: headerOf(layout) });
    }
    run = [];
  };
  for (const layout of layouts) {
    const { measure } = layout;
    const collapsible = collapseRests && layout.fullRest && !measure.repeatStart && measure.repeatCount === 0
      && measure.alternateEndings.length === 0;
    const previous = run[run.length - 1]?.measure;
    const breaksRun = !previous || measure.marker !== null || tempos.has(measure.index)
      || previous.timeSignature.beats !== measure.timeSignature.beats || previous.timeSignature.unit !== measure.timeSignature.unit
      || (layout.showFeel && measure.tripletFeel !== previous.tripletFeel);
    if (!collapsible) {
      flush();
      cells.push({ kind: "bar", key: `m${measure.number}`, first: measure.number, last: measure.number, layout, header: headerOf(layout) });
      continue;
    }
    if (breaksRun) flush();
    run.push(layout);
  }
  flush();
  return cells;
}

/**
 * Split a bar wider than `maxWidth` at beat boundaries (avoiding beams and tuplets) into segments.
 * Each segment then evens out its own beats (equal when the segment fits at `minFitScale`).
 */
export function splitMeasure(layout: MeasureLayout, maxWidth: number, density: Density = "regular", minFitScale = 1): MeasureLayout[] {
  if (layout.width * minFitScale <= maxWidth || layout.slots.length < 2) return [layout];
  const sp = SPACING[density];
  const groups = layout.voices.flatMap((voice) => [
    ...beamGroups(voice.beats, layout.measure),
    ...tupletGroups(voice.beats).map((group) => group.beats),
  ]);
  const crossesGroup = (time: number) => groups.some((group) => {
    const start = Math.min(...group.map((placed) => placed.beat.start));
    const end = Math.max(...group.map((placed) => placed.beat.start + placed.beat.duration));
    return start < time - epsilon && end > time + epsilon;
  });
  const continuationStart = (time: number) => {
    const labels = layout.voices.flatMap((voice) => voice.beats.filter((placed) => Math.abs(placed.beat.start - time) < epsilon && !placed.beat.grace)
      .map((placed) => placed.labelWidth));
    const graces = layout.voices.map((voice) => voice.beats.filter((placed) => placed.beat.grace && Math.abs(placed.beat.start - time) < epsilon)
      .reduce((sum, placed) => sum + placed.labelWidth + sp.graceGap, 0));
    return Math.max(sp.lead, Math.max(12, ...labels) / 2 + 6) + Math.max(0, ...graces);
  };
  const tailOf = (isLast: boolean) => sp.endPad + (isLast && layout.measure.repeatCount > 0 ? sp.repeat : 0);
  // Segments may be drawn down to `minFitScale`, so they may hold that much more.
  const capacity = maxWidth / minFitScale;
  const ranges: [number, number][] = [];
  let begin = 0;
  while (begin < layout.slots.length) {
    const startWidth = begin === 0 ? layout.contentStart : continuationStart(layout.slots[begin]!.start);
    let total = startWidth + sp.endPad;
    let end = begin;
    let lastGood = -1;
    while (end < layout.slots.length && (end === begin || total + layout.slots[end]!.width <= capacity)) {
      total += layout.slots[end]!.width;
      end++;
      const boundary = layout.slots[end]?.start;
      if (boundary !== undefined && !crossesGroup(boundary)) lastGood = end;
    }
    if (end < layout.slots.length && lastGood > begin) end = lastGood;
    ranges.push([begin, end]);
    begin = end;
  }
  // A segment without a new note (only held notes or rests) joins the previous one (RS14):
  // a line of music never consists of nothing but a rest.
  const hasAttack = ([from, to]: [number, number]) => {
    const start = layout.slots[from]!.start;
    const last = layout.slots[to - 1]!;
    const end = last.start + last.duration;
    return layout.voices.some((voice) => voice.beats.some(({ beat }) => beat.kind === "notes" && !beat.grace
      && beat.start >= start - epsilon && beat.start < end - epsilon));
  };
  for (let index = ranges.length - 1; index > 0; index--) {
    if (!hasAttack(ranges[index]!)) {
      ranges[index - 1]![1] = ranges[index]![1];
      ranges.splice(index, 1);
    }
  }
  if (ranges.length > 1 && !hasAttack(ranges[0]!)) {
    ranges[1]![0] = ranges[0]![0];
    ranges.shift();
  }
  if (ranges.length < 2) return [layout];
  return ranges.map(([from, to], index) => {
    const source = layout.slots.slice(from, to);
    const windowStart = source[0]!.start;
    const lastSlot = source[source.length - 1]!;
    const windowEnd = lastSlot.start + lastSlot.duration;
    const isLast = index === ranges.length - 1;
    const contentStart = index === 0 ? layout.contentStart : continuationStart(windowStart);
    const inWindow = (placed: PlacedBeat) => placed.beat.start >= windowStart - epsilon && placed.beat.start < windowEnd - epsilon;
    const windowed: MeasureLayout = {
      ...layout,
      slots: source,
      contentStart: source[0]!.x,
      contentEnd: lastSlot.x + lastSlot.width,
      width: lastSlot.x + lastSlot.width + tailOf(isLast),
      positions: layout.positions.filter((position) => position.time >= windowStart - epsilon && position.time < windowEnd - epsilon),
      voices: layout.voices.map((voice) => {
        const beats = voice.beats.filter(inWindow);
        // A repeated chord that starts a new line is spelled out again.
        const first = beats.find((placed) => !placed.beat.grace && placed.beat.kind === "notes");
        return { ...voice, beats: beats.map((placed) => placed === first && placed.repeat ? { ...placed, repeat: false } : placed) };
      }),
    };
    const moved = respaceMeasure(windowed, source.map((slot) => slot.width), contentStart);
    const carryIn = layout.voices.flatMap((voice) => voice.beats.filter((placed) => placed.beat.kind === "notes" && !placed.beat.grace
      && placed.beat.start < windowStart - epsilon && placed.beat.start + placed.beat.duration > windowStart + epsilon));
    return {
      ...moved,
      showMeter: index === 0 && layout.showMeter, showFeel: index === 0 && layout.showFeel,
      carryIn, window: { start: windowStart, end: windowEnd }, segment: { index, count: ranges.length },
    };
  });
}

// ---------------------------------------------------------------------------
// Systems (line breaking)
// ---------------------------------------------------------------------------

export type PlacedCell = { cell: ScoreCell; x: number; width: number };

export type SystemLayout = {
  cells: PlacedCell[];
  /** Total width including the gutter. */
  width: number;
  gutter: number;
  /** < 1 when a single cell is wider than the sheet and the system must be drawn smaller. */
  fitScale: number;
  /** Section marker that starts this system, if any. */
  section: string | null;
  /** Every section that begins in this system (rest-only sections can share a line). */
  sections: { name: string; first: number }[];
};

/**
 * Justify a row of cells to `target` px by evening out beats across the whole row: the
 * narrowest beats of every bar grow first, so a justified line has equal beats wherever its
 * width allows (RS5). A multi-bar rest stretches like a bar of four beats. Returns the new cells.
 */
export function fillRow(cells: ScoreCell[], target: number): { cell: ScoreCell; width: number }[] {
  const items = cells.map((cell) => {
    if (cell.kind === "multirest") {
      const span = cell.contentEnd - cell.contentStart;
      return { fixed: cell.width - span, values: [span / 4], weights: [4] };
    }
    const length = beatLength(cell.layout.measure);
    const weights = cell.layout.slots.map((slot) => slot.duration / length);
    const values = cell.layout.slots.map((slot, index) => slot.width / (weights[index] || 1));
    const span = cell.layout.slots.reduce((sum, slot) => sum + slot.width, 0);
    return { fixed: cellWidth(cell) - span, values, weights };
  });
  const natural = cells.reduce((sum, cell) => sum + cellWidth(cell), 0);
  if (target <= natural + 0.01) return cells.map((cell) => ({ cell, width: cellWidth(cell) }));
  const fixed = items.reduce((sum, item) => sum + item.fixed, 0);
  const level = weightedLevel(items.flatMap((item) => item.values), items.flatMap((item) => item.weights), target - fixed);
  return cells.map((cell, index) => {
    const item = items[index]!;
    const slotWidths = item.values.map((value, slot) => Math.max(value, level) * (item.weights[slot] ?? 0));
    const width = item.fixed + slotWidths.reduce((sum, value) => sum + value, 0);
    if (cell.kind === "multirest") return { cell: { ...cell, width, contentEnd: cell.contentEnd + width - cell.width }, width };
    return { cell: { ...cell, layout: respaceMeasure(cell.layout, slotWidths) }, width };
  });
}

/** Raise the narrowest widths to a common level so that they sum to `target` (wide cells keep their width). */
export function waterFill(widths: number[], target: number): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (widths.length === 0 || target <= total + 0.01) return [...widths];
  const sorted = [...widths].sort((a, b) => a - b);
  let level = target / widths.length;
  for (let raised = sorted.length; raised >= 1; raised--) {
    const fixed = sorted.slice(raised).reduce((sum, width) => sum + width, 0);
    const candidate = (target - fixed) / raised;
    const next = sorted[raised];
    if (candidate >= (sorted[raised - 1] ?? 0) - 0.001 && (next === undefined || candidate <= next + 0.001)) { level = candidate; break; }
  }
  return widths.map((width) => Math.max(width, level));
}

/**
 * Contiguous partition of `widths` into the fewest rows (≤ maxPerRow), balanced.
 * A row of several cells fits when it can be drawn at `minFit` scale or larger
 * (`rowWidth × minFit ≤ available`); rows that need shrinking cost more than rows with slack.
 */
export function balancedRows(widths: number[], available: number, maxPerRow: number, minFit = 1): number[][] {
  const count = widths.length;
  if (count === 0) return [];
  const capacity = available / minFit;
  // Greedy minimum row count.
  let rows = 0;
  let width = 0;
  let inRow = 0;
  for (const item of widths) {
    if (inRow > 0 && (inRow >= maxPerRow || width + item > capacity)) { rows++; width = 0; inRow = 0; }
    width += item;
    inRow++;
  }
  rows++;
  // DP over (index, rowsUsed) minimising the sum of squared slack, with exactly `rows` rows.
  const prefix = [0];
  for (const item of widths) prefix.push((prefix[prefix.length - 1] ?? 0) + item);
  const rowWidth = (from: number, to: number) => (prefix[to] ?? 0) - (prefix[from] ?? 0);
  const fits = (from: number, to: number) => to - from <= maxPerRow && (to - from === 1 || rowWidth(from, to) <= capacity);
  const cost: number[][] = Array.from({ length: rows + 1 }, () => Array<number>(count + 1).fill(Infinity));
  const choice: number[][] = Array.from({ length: rows + 1 }, () => Array<number>(count + 1).fill(-1));
  cost[0]![0] = 0;
  for (let row = 1; row <= rows; row++) {
    for (let to = 1; to <= count; to++) {
      for (let from = Math.max(0, to - maxPerRow); from < to; from++) {
        const before = cost[row - 1]![from]!;
        if (!Number.isFinite(before) || !fits(from, to)) continue;
        const slack = available - rowWidth(from, to);
        // Shrinking a row (smaller letters) is worse than leaving the same amount of slack.
        const penalty = slack >= 0 ? slack * slack : (to - from === 1 ? 0 : 9 * slack * slack);
        // Tie-break: put more bars in earlier rows (3 + 2 rather than 2 + 3).
        const value = before + penalty - (to - from) * (rows - row + 1) * 0.001;
        if (value < cost[row]![to]!) { cost[row]![to] = value; choice[row]![to] = from; }
      }
    }
  }
  if (!Number.isFinite(cost[rows]![count]!)) {
    // Fallback: greedy.
    const result: number[][] = [];
    let current: number[] = [];
    let currentWidth = 0;
    widths.forEach((item, index) => {
      if (current.length && (current.length >= maxPerRow || currentWidth + item > capacity)) { result.push(current); current = []; currentWidth = 0; }
      current.push(index);
      currentWidth += item;
    });
    if (current.length) result.push(current);
    return result;
  }
  const result: number[][] = [];
  let to = count;
  for (let row = rows; row > 0; row--) {
    const from = choice[row]![to]!;
    result.unshift(Array.from({ length: to - from }, (_, index) => from + index));
    to = from;
  }
  return result;
}

/**
 * Smallest scale a line may be drawn at to keep bars together (instead of one stretched bar
 * per line or splitting a bar). Print allows a little smaller (RS7).
 */
export const MIN_FIT_SCALE = 0.84;
export const MIN_FIT_SCALE_PRINT = 0.8;

export function layoutSystems({ cells, availableWidth, maxMeasures, gutter = 0, density = "regular", minFitScale = MIN_FIT_SCALE }: {
  cells: ScoreCell[];
  availableWidth: number;
  maxMeasures: number;
  gutter?: number;
  density?: Density;
  minFitScale?: number;
}): SystemLayout[] {
  const available = Math.max(80, availableWidth - gutter);
  // 1. Split bars that cannot fit on a line, even drawn a little smaller (see fitScale).
  const units: ScoreCell[] = cells.flatMap((cell) => {
    if (cell.kind !== "bar" || cell.layout.width * minFitScale <= available) return [cell];
    const parts = splitMeasure(cell.layout, available, density, minFitScale);
    return parts.map((layout, index): BarCell => ({
      ...cell, key: parts.length > 1 ? `${cell.key}.${index}` : cell.key, layout,
      header: index === 0 ? cell.header : { marker: null, feel: null, tempo: null, endings: [], repeatCount: index === parts.length - 1 ? cell.header.repeatCount : 0 },
    }));
  });
  // 2. Sections start new systems.
  //    Exception: consecutive sections that are nothing but rests share lines.
  const restOnly = (cell: ScoreCell) => cell.kind === "multirest" || cell.layout.fullRest;
  const sections: ScoreCell[][] = [];
  for (const cell of units) {
    const startsSection = cell.header.marker !== null && (cell.kind === "multirest" || cell.layout.segment.index === 0);
    const current = sections[sections.length - 1];
    const mergeRests = current !== undefined && restOnly(cell) && current.every(restOnly);
    if ((startsSection && !mergeRests) || !current) sections.push([]);
    sections[sections.length - 1]!.push(cell);
  }
  // 3. A grid width so short rows line up with full rows. The 40th percentile (not the median)
  //    keeps one section of wide bars from forcing everything to fewer bars per line (RV3).
  const natural = units.filter((cell) => cell.kind === "bar" && !cell.layout.fullRest).map(cellWidth).sort((a, b) => a - b);
  const typical = natural[Math.floor(natural.length * 0.4)] ?? available / maxMeasures;
  const perRow = Math.max(1, Math.min(maxMeasures, Math.floor(available / minFitScale / Math.max(1, typical))));
  const grid = available / perRow;
  const systems: SystemLayout[] = [];
  for (const section of sections) {
    const rows = balancedRows(section.map(cellWidth), available, maxMeasures, minFitScale);
    let uniformWidth: number | null = null;
    rows.forEach((indices, rowIndex) => {
      const rowCells = indices.map((index) => section[index]!);
      const widths = rowCells.map(cellWidth);
      const naturalWidth = widths.reduce((sum, width) => sum + width, 0);
      // Inner rows of a section are justified to the full width (unless that would more than
      // double them); a section's last row lines up with the grid of the rows above it.
      const lastRow = rowIndex === rows.length - 1;
      const target = naturalWidth > available ? naturalWidth
        : !lastRow && available / naturalWidth <= 2 ? available
          : Math.min(available, Math.max(naturalWidth, rowCells.length * (uniformWidth ?? grid)));
      const filled = fillRow(rowCells, target);
      uniformWidth = filled.every(({ width }) => Math.abs(width - filled[0]!.width) < 0.5) ? filled[0]!.width : uniformWidth;
      let x = gutter;
      const placed = filled.map(({ cell, width }) => {
        const result = { cell, x, width };
        x += width;
        return result;
      });
      const first = rowCells[0];
      systems.push({
        cells: placed, width: x, gutter,
        fitScale: naturalWidth > available ? (available + gutter) / (naturalWidth + gutter) : 1,
        section: rowIndex === 0 && first ? first.header.marker : null,
        sections: rowCells.filter((cell) => cell.header.marker !== null).map((cell) => ({ name: cell.header.marker!, first: cell.first })),
      });
    });
  }
  return systems;
}

// ---------------------------------------------------------------------------
// Vertical geometry
// ---------------------------------------------------------------------------

export type LaneGeometry = {
  kind: "contour" | "chord" | "drums";
  voiceIndex: number;
  top: number;
  tupletY: number | null;
  pitchTop: number;
  /** Baseline of the lowest letter (chord lanes) / centre line reference. */
  pitchBottom: number;
  beamY: number;
  headY: number;
  numbersY: number;
  lyricY: number | null;
  bottom: number;
  /**
   * Contour lanes: letters sit on staff steps (letter name + octave, so C and C♯ share a height),
   * `step` px per letter step; `low`/`high` are diatonic step numbers; `lowY` is the vertical
   * centre of a letter on the lowest step.
   */
  contour: { low: number; high: number; step: number; lowY: number; accidentalStyle: AccidentalStyle } | null;
  chordStep: number;
  drumRows: (DrumRow & { y: number })[];
};

export type SystemGeometry = {
  headerHeight: number;
  hasHeaderText: boolean;
  lanesTop: number;
  lanes: LaneGeometry[];
  barTop: number;
  barBottom: number;
  height: number;
};

export const CHORD_STEP = 24;
const CAP = TYPE.letter * CAP_HEIGHT;
/** The sharp rises above the cap height (0.88 em). */
const ACCIDENTAL_TOP = TYPE.letter * 0.88;

const LETTER_STEPS: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

/** Staff step of a pitch as spelled: letter index + 7 × octave (C♯4 and C4 share a step; D♭4 sits with D4). */
export function diatonicStep(midi: number, accidentalStyle: AccidentalStyle = "sharps"): number {
  const { name, octave } = noteParts(midi, accidentalStyle);
  return (LETTER_STEPS[name.charAt(0)] ?? 0) + 7 * octave;
}

/** Contour lane vertical spacing: px per letter step for a range of `steps` letter steps (RS4). */
export function contourStep(steps: number, density: Density = "regular"): number {
  if (steps <= 0) return 0;
  const maxBand = density === "compact" ? 60 : 84;
  return Math.min(7, Math.max(4.5, maxBand / steps));
}

/** Letter baseline for a contour lane note (transposed midi). */
export function contourBaseline(lane: LaneGeometry, midi: number): number {
  if (!lane.contour) return lane.pitchBottom;
  const step = diatonicStep(midi, lane.contour.accidentalStyle);
  return lane.contour.lowY - (step - lane.contour.low) * lane.contour.step + CAP / 2;
}

/** Letter baseline of the i-th note (sorted high→low) of a chord in a chord lane. */
export function chordBaseline(lane: LaneGeometry, noteCount: number, noteIndex: number, grace = false): number {
  return lane.pitchBottom - (noteCount - noteIndex - 1) * lane.chordStep * (grace ? 0.75 : 1);
}

/** Header height and text baselines for a given small-text scale (≥ 1 when the score is drawn small). */
export function headerMetrics(hasHeaderText: boolean, textScale = 1) {
  const height = Math.round(hasHeaderText ? 26 + 16 * textScale : 8 + 12 * textScale);
  return { height, markBaseline: Math.round(TYPE.marker * textScale + 5), numberBaseline: height - 6 };
}

export function layoutLanes({ system, plan, showLyrics, density = "regular", accidentalStyle = "sharps", textScale = 1 }: {
  system: SystemLayout;
  plan: TrackPlan;
  showLyrics: boolean;
  density?: Density;
  accidentalStyle?: AccidentalStyle;
  /** Small helper text (beat numbers, captions) is drawn this much larger to stay legible when the score is small. */
  textScale?: number;
}): SystemGeometry {
  const compact = density === "compact";
  const bars = system.cells.flatMap((placed) => (placed.cell.kind === "bar" ? [placed.cell.layout] : []));
  const hasHeaderText = system.cells.some(({ cell }) => cell.header.marker || cell.header.feel || cell.header.tempo
    || cell.header.endings.length || cell.header.repeatCount);
  const headerHeight = headerMetrics(hasHeaderText, textScale).height;
  // Lines of nothing but rests need no pitch band.
  const silent = bars.every((layout) => layout.fullRest);
  const lanesTop = headerHeight + 2;
  const voiceCount = plan.percussion ? 1 : Math.max(1, ...bars.map((layout) => layout.voices.length));
  const stem = compact ? 26 : RHYTHM.stemLength;
  const beatNumberSize = TYPE.beatNumber * textScale;
  let top = lanesTop;
  const lanes: LaneGeometry[] = [];
  for (let voiceIndex = 0; voiceIndex < voiceCount; voiceIndex++) {
    const beatsOf = (layout: MeasureLayout) => plan.percussion
      ? layout.voices.flatMap((voice) => voice.beats)
      : layout.voices[voiceIndex]?.beats ?? [];
    const hasTuplets = !plan.percussion && bars.some((layout) => beatsOf(layout).some((placed) => (placed.beat.tuplet ?? 0) > 1 && !placed.beat.grace));
    const hasLyrics = showLyrics && !plan.percussion && bars.some((layout) => beatsOf(layout)
      .some(({ beat }) => beat.kind === "notes" && beat.lyric !== null));
    const tupletY = hasTuplets ? top + 12 : null;
    // Tuplet brackets get their own row so the highest letters (and their sharps) never touch the "3" (RS19).
    const pitchTop = top + (hasTuplets ? 24 : 4);
    const voicePlan = plan.voices[voiceIndex] ?? { kind: "chord" as const };
    let kind: LaneGeometry["kind"] = plan.percussion ? "drums" : voicePlan.kind;
    let pitchBottom: number;
    let contour: LaneGeometry["contour"] = null;
    let drumRows: LaneGeometry["drumRows"] = [];
    let beamY: number;
    let headY: number;
    if (silent) {
      pitchBottom = pitchTop + 10;
      beamY = pitchBottom;
      headY = beamY + stem;
      if (kind === "contour") kind = "chord";
    } else if (kind === "drums") {
      const step = compact ? 13 : 15;
      drumRows = plan.drumRows.map((row, index) => ({ ...row, y: pitchTop + 8 + index * step }));
      pitchBottom = pitchTop + 8 + Math.max(0, plan.drumRows.length - 1) * step + 8;
      beamY = pitchBottom;
      headY = pitchBottom + 2;
    } else {
      if (voicePlan.kind === "contour") {
        const low = diatonicStep(voicePlan.low, accidentalStyle);
        const high = diatonicStep(voicePlan.high, accidentalStyle);
        const step = contourStep(high - low, density);
        // Leave room for a sharp above the highest letter.
        const highY = pitchTop + ACCIDENTAL_TOP - CAP / 2 + 1;
        const lowY = highY + (high - low) * step;
        contour = { low, high, step, lowY, accidentalStyle };
        pitchBottom = lowY + CAP / 2;
      } else {
        kind = "chord";
        const chordSize = Math.max(1, ...bars.flatMap((layout) => beatsOf(layout).map((placed) => placed.notes.length)));
        pitchBottom = pitchTop + CAP + 2 + (chordSize - 1) * CHORD_STEP;
      }
      beamY = pitchBottom + (compact ? 7 : 9);
      headY = beamY + stem;
    }
    const numbersY = headY + 6 + beatNumberSize;
    // A clear line between beat numbers and lyrics (RS19).
    const lyricY = hasLyrics ? numbersY + 23 : null;
    const bottom = (lyricY ?? numbersY) + 6;
    lanes.push({ kind, voiceIndex, top, tupletY, pitchTop, pitchBottom, beamY, headY, numbersY, lyricY, bottom, contour, chordStep: CHORD_STEP, drumRows });
    top = bottom + (compact ? 8 : 12);
  }
  const last = lanes[lanes.length - 1]!;
  return {
    headerHeight, hasHeaderText, lanesTop, lanes,
    barTop: lanesTop, barBottom: last.headY + 7,
    height: last.bottom + 4,
  };
}

export type OctaveGuide = {
  /** Octave number of the C this line starts ("C4 and up are above this line"). */
  octave: number;
  y: number;
  /** Visible stretches of the dotted line: it breaks around letters instead of striking them (RS3). */
  segments: [number, number][];
};

/** Octave guide lines of a contour lane, between the B and C steps, broken around letters. */
export function octaveGuides(system: SystemLayout, lane: LaneGeometry, options: { transpose: number; accidentalStyle: AccidentalStyle }): OctaveGuide[] {
  const contour = lane.contour;
  if (!contour || contour.step <= 0) return [];
  const guides: OctaveGuide[] = [];
  for (let step = Math.ceil((contour.low + 1) / 7) * 7; step <= contour.high; step += 7) {
    const y = contour.lowY - (step - 0.5 - contour.low) * contour.step;
    const gaps: [number, number][] = [];
    for (const placed of system.cells) {
      if (placed.cell.kind !== "bar") continue;
      for (const item of placed.cell.layout.voices[lane.voiceIndex]?.beats ?? []) {
        if (item.beat.kind !== "notes") continue;
        const size = item.beat.grace ? TYPE.graceLetter : TYPE.letter;
        for (const note of item.notes) {
          if (note.kind !== "pitch") continue;
          const baseline = contourBaseline(lane, note.midi + options.transpose) + (item.beat.grace ? -2 : 0);
          if (y < baseline - size * 0.88 - 2 || y > baseline + 4) continue;
          const x = placed.x + item.x;
          gaps.push([x - item.labelWidth / 2 - 3, x + item.labelWidth / 2 + 3]);
        }
      }
    }
    gaps.sort((a, b) => a[0] - b[0]);
    const segments: [number, number][] = [];
    let cursor = system.gutter;
    for (const [from, to] of gaps) {
      if (from > cursor + 4) segments.push([cursor, from]);
      cursor = Math.max(cursor, to);
    }
    if (system.width > cursor + 4) segments.push([cursor, system.width]);
    guides.push({ octave: step / 7, y, segments });
  }
  return guides;
}

// ---------------------------------------------------------------------------
// Lyrics
// ---------------------------------------------------------------------------

export type LyricLayout = {
  syllables: { x: number; text: string; beatId: string; width: number }[];
  hyphens: { x: number }[];
  extenders: { x1: number; x2: number }[];
};

export function layoutLyrics(system: SystemLayout, voiceIndex: number): LyricLayout {
  const result: LyricLayout = { syllables: [], hyphens: [], extenders: [] };
  type Pending = { right: number; hyphen: boolean; holdEnd: number | null };
  let pending: Pending | null = null;
  const closeExtender = () => {
    if (pending?.holdEnd !== null && pending?.holdEnd !== undefined && pending.holdEnd > pending.right + 4) {
      result.extenders.push({ x1: pending.right + 3, x2: pending.holdEnd });
    }
  };
  for (const placed of system.cells) {
    if (placed.cell.kind !== "bar") {
      closeExtender();
      pending = null;
      continue;
    }
    const beats = placed.cell.layout.voices[voiceIndex]?.beats ?? [];
    for (const item of beats) {
      const { beat } = item;
      if (beat.kind !== "notes" || beat.grace || !beat.lyric) continue;
      const x = placed.x + item.x;
      if (beat.lyric.kind === "syllable") {
        const width = textWidth(beat.lyric.text, TYPE.lyric, "lora-400");
        const left = x - width / 2;
        if (pending) {
          closeExtender();
          if (pending.hyphen) {
            const gap = left - pending.right;
            const repeats = gap > 90 ? Math.floor(gap / 60) : 1;
            for (let index = 1; index <= repeats; index++) result.hyphens.push({ x: pending.right + gap * index / (repeats + 1) });
          }
        }
        result.syllables.push({ x, text: beat.lyric.text, beatId: beat.id, width });
        pending = { right: x + width / 2, hyphen: beat.lyric.hyphen, holdEnd: null };
      } else {
        const end = x + RHYTHM.headRx;
        if (pending) pending.holdEnd = end;
        else pending = { right: system.gutter - 3, hyphen: false, holdEnd: end };
      }
    }
  }
  if (pending) {
    closeExtender();
    if (pending.hyphen) result.hyphens.push({ x: Math.min(pending.right + 9, system.width - 4) });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Accessible descriptions
// ---------------------------------------------------------------------------

function durationName(beat: Beat): string {
  const base = beat.denominator <= 1 ? "whole" : beat.denominator === 2 ? "half" : beat.denominator === 4 ? "quarter"
    : beat.denominator === 8 ? "eighth" : beat.denominator === 16 ? "sixteenth" : beat.denominator === 32 ? "thirty-second" : `1/${beat.denominator}`;
  return `${beat.dots === 1 ? "dotted " : beat.dots > 1 ? "double-dotted " : ""}${base}`;
}

export function formatBeats(beats: number): string {
  const rounded = Math.round(beats * 100) / 100;
  const whole = Math.floor(rounded + epsilon);
  const fraction = rounded - whole;
  const fractionWords = Math.abs(fraction - 0.5) < 0.02 ? "half" : Math.abs(fraction - 0.25) < 0.02 ? "quarter"
    : Math.abs(fraction - 0.75) < 0.02 ? "three quarters" : null;
  if (fraction < 0.02) return `${whole} ${whole === 1 ? "beat" : "beats"}`;
  if (fractionWords && whole === 0) return fractionWords === "half" ? "half a beat" : fractionWords === "quarter" ? "a quarter beat" : "three quarters of a beat";
  if (fractionWords === "half") return `${whole} and a half beats`;
  return `${rounded} beats`;
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function positionName(time: number, measure: Pick<Measure, "timeSignature">): string {
  const length = beatLength(measure);
  const value = time / length;
  const beat = Math.floor(value + epsilon);
  const fraction = value - beat;
  if (fraction < 0.02) return `${beat + 1}`;
  if (Math.abs(fraction - 0.5) < 0.02) return `the and of ${beat + 1}`;
  if (Math.abs(fraction - 0.25) < 0.02) return `the e of ${beat + 1}`;
  if (Math.abs(fraction - 0.75) < 0.02) return `the a of ${beat + 1}`;
  return `beat ${Math.round((value + 1) * 100) / 100}`;
}

function describeVoice(beats: Beat[], measure: Measure, options: { transpose: number; accidentalStyle: AccidentalStyle; ties?: TieInfo }): string {
  const { transpose, accidentalStyle, ties } = options;
  const parts: string[] = [];
  let group: { key: string; items: string[]; name: string; tuplet: number | null } | null = null;
  let grace: string[] = [];
  const flush = () => {
    if (!group) return;
    const label = group.items.length > 1 ? `${group.name} notes` : group.name;
    const prefix = group.tuplet === 3 ? "triplet: " : group.tuplet ? `tuplet of ${group.tuplet}: ` : "";
    parts.push(`${prefix}${group.items.join(", ")}, ${label}`);
    group = null;
  };
  const length = beatLength(measure);
  for (const beat of beats) {
    if (beat.kind === "rest") {
      if (beat.grace) continue;
      flush();
      parts.push(`rest, ${formatBeats(beat.duration / length)}`);
      continue;
    }
    const notes = sortedNotes(beat);
    const names = [...notes].reverse().map((note) => {
      const index = notes.indexOf(note);
      const name = note.kind === "pitch" ? spokenPitch(note.midi + transpose, accidentalStyle) : note.label;
      return `${name}${ties?.tiedTo.has(`${beat.id}:${index}`) ? " held" : ""}`;
    });
    const text = names.length > 1 ? `chord ${names.join(" ")}` : names[0] ?? "";
    if (beat.grace) { grace.push(text); continue; }
    const item = grace.length ? `grace note ${grace.join(", ")}, then ${text}` : text;
    grace = [];
    const key = `${beat.denominator}:${beat.dots}:${beat.tuplet ?? ""}`;
    if (!group || group.key !== key) {
      flush();
      group = { key, items: [], name: durationName(beat), tuplet: beat.tuplet && beat.tuplet > 1 ? beat.tuplet : null };
    }
    group.items.push(item);
  }
  flush();
  return parts.join("; ");
}

function describeDrums(beats: Beat[], measure: Measure, rows: DrumRow[]): string {
  const byRow = new Map<number, number[]>();
  for (const beat of beats) {
    if (beat.kind !== "notes") continue;
    for (const note of beat.notes) {
      const times = byRow.get(note.midi) ?? [];
      if (!times.some((time) => Math.abs(time - beat.start) < epsilon)) times.push(beat.start);
      byRow.set(note.midi, times);
    }
  }
  const ordered = rows.length ? rows.filter((row) => byRow.has(row.midi)) : [...byRow.keys()].map((midi) => drumRowFor({ kind: "pitch", midi, tie: false }));
  return ordered.map((row) => {
    const times = (byRow.get(row.midi) ?? []).sort((a, b) => a - b);
    const name = row.name.charAt(0).toUpperCase() + row.name.slice(1);
    return `${name} on ${joinList(times.map((time) => positionName(time, measure)))}`;
  }).join(". ");
}

function lyricLine(beats: Beat[]): string {
  let line = "";
  let joinNext = false;
  for (const beat of beats) {
    if (beat.kind !== "notes" || beat.lyric?.kind !== "syllable") continue;
    line += `${line && !joinNext ? " " : ""}${beat.lyric.text}`;
    joinNext = beat.lyric.hyphen;
  }
  return line.replace(/[\s,.;:!?]+$/u, "");
}

export function describeMeasure(measure: Measure, options: {
  previous?: Measure; transpose: number; accidentalStyle: AccidentalStyle; showLyrics?: boolean;
  ties?: TieInfo; percussion?: boolean; drumRows?: DrumRow[];
  /** Printed tempo change at this bar (see tempoMarks). */
  tempo?: number | null;
}): string {
  const { previous, showLyrics = true } = options;
  const sentences = [`Bar ${measure.number}.`];
  if (measure.marker) sentences.push(`${measure.marker}.`);
  if (options.tempo) sentences.push(`Tempo ${Math.round(options.tempo)}.`);
  if (!previous || previous.timeSignature.beats !== measure.timeSignature.beats || previous.timeSignature.unit !== measure.timeSignature.unit) {
    sentences.push(`${measure.timeSignature.beats}/${measure.timeSignature.unit} time.`);
  }
  if (measure.tripletFeel && (!previous || previous.tripletFeel !== measure.tripletFeel)) sentences.push(`${feelLabel(measure.tripletFeel)}.`);
  const duration = measureDuration(measure);
  if (measure.voices.every((voice) => isFullRest(voice.beats, duration))) {
    sentences.push(`Rest, ${formatBeats(duration / beatLength(measure))}.`);
  } else if (options.percussion) {
    const text = describeDrums(measure.voices.flatMap((voice) => voice.beats), measure, options.drumRows ?? []);
    sentences.push(`${text}.`);
  } else {
    const voices = measure.voices.map((voice) => describeVoice(voice.beats, measure, options));
    const body = voices.length > 1 ? voices.map((text, index) => `Voice ${index + 1}: ${text}`).join(". ") : voices[0] ?? "";
    sentences.push(`${body.charAt(0).toUpperCase()}${body.slice(1)}.`);
    if (showLyrics) {
      const lyrics = lyricLine(measure.voices.flatMap((voice) => voice.beats));
      if (lyrics) sentences.push(`Lyrics: ${lyrics}.`);
    }
  }
  if (measure.repeatStart) sentences.push("Repeat starts.");
  if (measure.alternateEndings.length) sentences.push(`Ending ${measure.alternateEndings.join(", ")}.`);
  if (measure.repeatCount) sentences.push(`Repeat, play ${measure.repeatCount} times.`);
  return sentences.join(" ");
}

/**
 * Caption for the bar being counted inside a multi-bar rest (RS11): counts down the bars still
 * to come after this one, and in the last bar counts the beats and names the first note.
 * Returns variants from most to least detailed; the caller picks the first that fits.
 */
export function multiRestCaption(position: number, count: number, beat: number, next: string | null): string[] {
  const remaining = count - position;
  if (remaining > 0) {
    return [
      `Bar ${position} of ${count} · ${remaining} more after this`,
      `Bar ${position} of ${count} · ${remaining} more`,
      `${position} of ${count} · ${remaining} more`,
      `${position}/${count}`,
    ];
  }
  return [
    ...(next ? [`Get ready · ${beat} · next ${next}`] : []),
    `Get ready · ${beat}`,
    `Ready · ${beat}`,
    `${beat}`,
  ];
}

export function describeMultiRest(measures: Measure[]): string {
  const first = measures[0];
  const last = measures[measures.length - 1];
  if (!first || !last) return "";
  const marker = first.marker ? ` ${first.marker}.` : "";
  return `Bars ${first.number} to ${last.number}:${marker} Rest, ${measures.length} bars of ${first.timeSignature.beats}/${first.timeSignature.unit}.`;
}
