/**
 * Pure practice/playhead logic on top of a PlaybackTimeline: mapping between
 * bar numbers and seconds, smart start, rest skipping, loop ranges, speed and
 * count-in. No audio, no DOM — everything here is unit tested.
 */
import type { LoopRange, Playhead } from "../shared/playback-contract";
import { measureIndexAt } from "./timeline";
import type { PlaybackMeasure, PlaybackTimeline } from "./timeline";

/**
 * One speed range for every control (stepper, keys, links, stored preference):
 * 40–125 % in 5 % steps — the speeds anyone actually practises at.
 */
export const MIN_SPEED = 0.4;
export const MAX_SPEED = 1.25;
export const SPEED_STEP = 0.05;

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1;
  const rounded = Math.round(speed / SPEED_STEP) * SPEED_STEP;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, Number(rounded.toFixed(2))));
}

/** Step speed by `steps` × 5 %. */
export function stepSpeed(speed: number, steps: number): number {
  return clampSpeed(speed + steps * SPEED_STEP);
}

/** Where `position` is, as bar + fraction. */
export function playheadAt(timeline: PlaybackTimeline, position: number): Playhead {
  const index = measureIndexAt(timeline.measures, position);
  const measure = timeline.measures[index];
  if (!measure) return { measure: 1, fraction: 0 };
  const fraction = measure.duration > 0 ? (position - measure.start) / measure.duration : 0;
  return { measure: measure.number, fraction: Math.min(1, Math.max(0, fraction)) };
}

/**
 * Index in playing order of bar `number`. With repeats a bar can occur more
 * than once: pick the occurrence closest to `nearIndex` (earlier on ties).
 */
export function measureIndexFor(timeline: PlaybackTimeline, number: number, nearIndex = 0): number {
  let best = -1;
  timeline.measures.forEach((measure, index) => {
    if (measure.number !== number) return;
    if (best === -1 || Math.abs(index - nearIndex) < Math.abs(best - nearIndex)) best = index;
  });
  return best;
}

/** Start time of bar `number` (nearest occurrence to `nearPosition`), or null when the bar doesn't exist. */
export function secondsForMeasure(timeline: PlaybackTimeline, number: number, nearPosition = 0): number | null {
  const index = measureIndexFor(timeline, number, measureIndexAt(timeline.measures, nearPosition));
  return timeline.measures[index]?.start ?? null;
}

/** Map a playhead (from another part of the same song) onto this timeline. */
export function secondsForPlayhead(timeline: PlaybackTimeline, playhead: Playhead, nearPosition = 0): number | null {
  const index = measureIndexFor(timeline, playhead.measure, measureIndexAt(timeline.measures, nearPosition));
  const measure = timeline.measures[index];
  if (!measure) return null;
  return measure.start + measure.duration * Math.min(0.999, Math.max(0, playhead.fraction));
}

/** Clamp a bar number to the bars that exist in this timeline. */
export function clampMeasure(timeline: PlaybackTimeline, number: number): number {
  const numbers = timeline.measures.map((measure) => measure.number);
  const first = Math.min(...numbers);
  const last = Math.max(...numbers);
  if (!Number.isFinite(number)) return first;
  return Math.min(last, Math.max(first, Math.round(number)));
}

/** First bar in which a note starts, or null for an empty part. */
export function firstNoteMeasure(timeline: PlaybackTimeline): PlaybackMeasure | null {
  return timeline.measures.find((measure) => measure.hasOnset) ?? null;
}

/**
 * When `position` is inside a run of two or more silent bars, the next bar in
 * which a note starts (so the UI can offer "Rests until bar 21 · Skip").
 */
export function nextNoteMeasure(timeline: PlaybackTimeline, position: number): PlaybackMeasure | null {
  const { measures } = timeline;
  const index = measureIndexAt(measures, position);
  if (index < 0 || measures[index]?.sounding) return null;
  let first = index;
  while (first > 0 && !measures[first - 1]?.sounding) first--;
  let next = index;
  while (next < measures.length && !measures[next]?.sounding) next++;
  if (next - first < 2) return null;
  const target = measures.slice(next).find((measure) => measure.hasOnset);
  return target ?? null;
}

/** Loop range in seconds: from the start of `loop.start` to the end of `loop.end`, in playing order. */
export function loopSeconds(timeline: PlaybackTimeline, loop: LoopRange, nearPosition = 0): { start: number; end: number } | null {
  const near = measureIndexAt(timeline.measures, nearPosition);
  let startIndex = measureIndexFor(timeline, loop.start, near);
  if (startIndex < 0) return null;
  let endIndex = timeline.measures.findIndex((measure, index) => index >= startIndex && measure.number === loop.end);
  if (endIndex < 0) endIndex = measureIndexFor(timeline, loop.end, startIndex);
  if (endIndex < 0) return null;
  if (endIndex < startIndex) [startIndex, endIndex] = [endIndex, startIndex];
  const first = timeline.measures[startIndex];
  const last = timeline.measures[endIndex];
  if (!first || !last) return null;
  return { start: first.start, end: last.start + last.duration };
}

/** Normalise a loop to an ordered range of existing bars. */
export function normalizeLoop(timeline: PlaybackTimeline, loop: LoopRange | null): LoopRange | null {
  if (!loop || timeline.measures.length === 0) return null;
  const a = clampMeasure(timeline, loop.start);
  const b = clampMeasure(timeline, loop.end);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

/**
 * Shift-click on a bar with a loop already set: a bar outside the loop moves
 * the edge on its side; a bar inside moves the *nearer* edge (ties move the
 * end), so the range can shrink from either side.
 */
export function extendLoop(loop: LoopRange, clicked: number): LoopRange {
  if (clicked < loop.start) return { start: clicked, end: loop.end };
  if (clicked > loop.end) return { start: loop.start, end: clicked };
  return clicked - loop.start < loop.end - clicked ? { start: clicked, end: loop.end } : { start: loop.start, end: clicked };
}

/**
 * Shift-click looping (RF2). `anchor` is the last bar the user picked with a
 * plain click or the bar field — never the moving playhead.
 *  - With a loop: extend/shrink it (`extendLoop`).
 *  - Without a loop but with an anchor: loop anchor…clicked.
 *  - Otherwise: loop just the clicked bar; the next shift-click makes the range.
 * The anchor is consumed once a loop exists.
 */
export function shiftClickLoop(loop: LoopRange | null, anchor: number | null, clicked: number): { loop: LoopRange; anchor: null } {
  if (loop) return { loop: extendLoop(loop, clicked), anchor: null };
  if (anchor !== null) return { loop: { start: Math.min(anchor, clicked), end: Math.max(anchor, clicked) }, anchor: null };
  return { loop: { start: clicked, end: clicked }, anchor: null };
}

/**
 * "Start at bar N" / "End at bar N" (touch-friendly loop editing): move one
 * edge to `measure`, pushing the other edge along when they would cross.
 */
export function setLoopEdge(loop: LoopRange | null, edge: "start" | "end", measure: number): LoopRange {
  if (edge === "start") return { start: measure, end: Math.max(measure, loop?.end ?? measure) };
  return { start: Math.min(measure, loop?.start ?? measure), end: measure };
}

/**
 * The one default loop (Loop button, L key, "Loop this section"): the section
 * around `measure` when it is 2–16 bars long, otherwise 4 bars from `measure`.
 * `sectionStarts` are the first bar numbers of rehearsal marks, ascending.
 */
export function defaultLoopRange(sectionStarts: number[], lastMeasure: number, measure: number): LoopRange {
  let start: number | null = null;
  let next: number | null = null;
  for (const number of sectionStarts) {
    if (number <= measure) start = number;
    else { next = number; break; }
  }
  if (start !== null) {
    const end = (next ?? lastMeasure + 1) - 1;
    const length = end - start + 1;
    if (length >= 2 && length <= 16) return { start, end };
  }
  return { start: measure, end: Math.max(measure, Math.min(lastMeasure, measure + 3)) };
}

/**
 * What switching the loop on means: reuse the last loop when the playhead is
 * still inside it, else the default loop.
 */
export function loopToTurnOn(lastLoop: LoopRange | null, measure: number, fallback: LoopRange): LoopRange {
  return lastLoop && measure >= lastLoop.start && measure <= lastLoop.end ? lastLoop : fallback;
}

/**
 * The bar field (RF9): keep the digits before the first non-digit
 * ("12.5" → "12"), at most 4.
 */
export function sanitizeBarInput(value: string): string {
  return value.trim().match(/^\d{0,4}/)?.[0] ?? "";
}

/**
 * Resolve typed bar text to an existing bar: empty → null (revert), otherwise
 * clamp to the part and snap to the nearest existing bar number (numbering can
 * have gaps); ties go to the earlier bar.
 */
export function resolveBarInput(text: string, numbers: readonly number[]): number | null {
  const digits = sanitizeBarInput(text);
  if (digits === "" || numbers.length === 0) return null;
  const value = Number(digits);
  let best = numbers[0]!;
  for (const number of numbers) {
    if (Math.abs(number - value) < Math.abs(best - value)) best = number;
  }
  return best;
}

/** Is `position` inside the loop (seconds range)? */
export function insideLoop(range: { start: number; end: number } | null, position: number): boolean {
  return range !== null && position >= range.start - 1e-6 && position < range.end - 1e-6;
}

/** Why Play starts where it does (drives the Play label and readout). */
export type StartReason = "loop" | "resume" | "replay" | "visible" | "first-note";

export type StartContext = {
  timeline: PlaybackTimeline;
  /** Current playhead position, seconds. */
  position: number;
  /** The user placed the playhead (click, bar field, seek, pause). */
  userSet: boolean;
  /** The previous run reached the end of the part. */
  ended: boolean;
  loop: LoopRange | null;
  /**
   * First bar of the topmost fully visible line, when the reader has scrolled
   * the first line of the score out of view; null when the top is in view.
   */
  visibleMeasure: number | null;
};

/**
 * Smart start (F2): decide where Play begins.
 *  1. A loop wins: start at the playhead if it is inside the loop, else the loop start.
 *  2. After the part ended: start again from the first note.
 *  3. A playhead the user placed is respected.
 *  4. Otherwise start where the reader is looking (if scrolled), but never in
 *     the silent bars before the first note.
 */
export function resolveStart({ timeline, position, userSet, ended, loop, visibleMeasure }: StartContext): { seconds: number; reason: StartReason } {
  const first = firstNoteMeasure(timeline);
  const firstStart = first?.start ?? 0;
  if (loop) {
    const range = loopSeconds(timeline, loop, position);
    if (range) return userSet && !ended && insideLoop(range, position) ? { seconds: position, reason: "resume" } : { seconds: range.start, reason: "loop" };
  }
  if (ended) return { seconds: firstStart, reason: "replay" };
  if (userSet) return position >= timeline.duration ? { seconds: firstStart, reason: "replay" } : { seconds: position, reason: "resume" };
  if (visibleMeasure !== null) {
    const visible = secondsForMeasure(timeline, visibleMeasure);
    if (visible !== null && visible > firstStart) return { seconds: visible, reason: "visible" };
  }
  return { seconds: firstStart, reason: "first-note" };
}

export function resolveStartSeconds(context: StartContext): number {
  return resolveStart(context).seconds;
}

/**
 * The bar Play will start on (RF5) — the same decision as `resolveStartSeconds`,
 * so the Play label, the readout and Play itself always agree.
 */
export function resolveStartMeasure(context: StartContext): { measure: number; reason: StartReason } | null {
  if (context.timeline.measures.length === 0) return null;
  const { seconds, reason } = resolveStart(context);
  return { measure: playheadAt(context.timeline, seconds).measure, reason };
}

/**
 * Where "Back to start" goes: the loop start; else the first note; pressing
 * it again while already at the first note goes to the very beginning.
 */
export function backToStartSeconds(timeline: PlaybackTimeline, position: number, loop: LoopRange | null): number {
  if (loop) {
    const range = loopSeconds(timeline, loop, position);
    if (range) return range.start;
  }
  const firstStart = firstNoteMeasure(timeline)?.start ?? 0;
  return Math.abs(position - firstStart) < 0.01 ? 0 : firstStart;
}

/** Position after stepping `delta` bars in playing order (lands on bar starts). */
export function stepSeconds(timeline: PlaybackTimeline, position: number, delta: number): number {
  const { measures } = timeline;
  if (measures.length === 0) return 0;
  const index = measureIndexAt(measures, position);
  const current = measures[index];
  // Stepping back from inside a bar first returns to its start (like a media player's ⏮).
  const offset = delta < 0 && current && position - current.start > Math.min(0.5, current.duration * 0.25) ? 1 : 0;
  const target = Math.min(measures.length - 1, Math.max(0, index + delta + offset));
  return measures[target]?.start ?? 0;
}

/** One bar of count-in clicks for the bar containing `position`, scaled by speed (audio seconds). */
export function countInFor(timeline: PlaybackTimeline, position: number, speed: number): { beats: number; beatSeconds: number } {
  const measure = timeline.measures[measureIndexAt(timeline.measures, position)];
  if (!measure || measure.duration <= 0) return { beats: 4, beatSeconds: 0.5 / speed };
  return { beats: measure.pulses, beatSeconds: measure.duration / measure.pulses / speed };
}

