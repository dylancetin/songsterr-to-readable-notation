import type { Measure, ScoreNote, ScoreTrack } from "../shared/model";

export type PlaybackNote = Pick<ScoreNote, "kind" | "midi"> & { start: number; duration: number };

/**
 * One bar in *playing order*. With repeats played as written, the same bar
 * number can appear more than once (`pass` tells the occurrences apart).
 * Times are in score seconds at the written tempo (speed 1).
 */
export type PlaybackMeasure = {
  /** Bar number as printed (`Measure.number`). */
  number: number;
  /** Index into `track.measures`. */
  index: number;
  /** 1-based pass through the enclosing repeat. */
  pass: number;
  start: number;
  duration: number;
  /** Metronome pulses in this bar (beats; compound meters count dotted beats). */
  pulses: number;
  /** A note starts in this bar. */
  hasOnset: boolean;
  /** Any note sounds during this bar (onset or held over). */
  sounding: boolean;
};

export type PlaybackClick = { time: number; accent: boolean };

export type PlaybackTimeline = {
  notes: PlaybackNote[];
  measures: PlaybackMeasure[];
  /** Metronome pulses for the whole timeline, sorted by time. */
  clicks: PlaybackClick[];
  duration: number;
};

export type TimelineOptions = {
  /** Play repeat signs and alternate endings as written (default true). */
  repeats?: boolean;
};

function swingPosition(position: number, feel: string | null): number {
  const pair = feel === "8th" ? 1 : feel === "16th" ? 0.5 : null;
  if (pair === null) return position;
  const base = Math.floor(position / pair) * pair;
  const fraction = (position - base) / pair;
  return base + pair * (fraction <= 0.5 ? fraction * 4 / 3 : 2 / 3 + (fraction - 0.5) * 2 / 3);
}

/** Pulses per bar: 6/8, 9/8, 12/8 count dotted quarters; everything else counts the written beat. */
export function measurePulses(timeSignature: Measure["timeSignature"]): number {
  const { beats, unit } = timeSignature;
  if (unit >= 8 && beats > 3 && beats % 3 === 0) return beats / 3;
  return Math.max(1, beats);
}

/**
 * Expand repeat signs and alternate endings into playing order.
 * `repeatCount` on a closing bar is the total number of times the section is
 * played. Falls back to written order if the markup is inconsistent.
 */
export function playingOrder(measures: readonly Measure[]): { index: number; pass: number }[] {
  const linear = measures.map((_, index) => ({ index, pass: 1 }));
  if (!measures.some((measure) => measure.repeatCount > 0 || measure.alternateEndings.length > 0)) return linear;
  const order: { index: number; pass: number }[] = [];
  const jumps = new Map<number, number>();
  let sectionStart = 0;
  let pass = 1;
  let index = 0;
  let afterEnding = false;
  const limit = measures.length * 6;
  while (index < measures.length) {
    if (order.length > limit) return linear;
    const measure = measures[index];
    if (!measure) break;
    if ((measure.repeatStart && index !== sectionStart) || (afterEnding && measure.alternateEndings.length === 0)) {
      // A new repeat section, or the first bar after the last alternate ending.
      sectionStart = index;
      pass = 1;
    }
    afterEnding = false;
    if (measure.alternateEndings.length > 0 && !measure.alternateEndings.includes(pass)) {
      index++;
      continue;
    }
    order.push({ index, pass });
    afterEnding = measure.alternateEndings.length > 0;
    if (measure.repeatCount > 1) {
      const done = jumps.get(index) ?? 0;
      if (done < measure.repeatCount - 1) {
        jumps.set(index, done + 1);
        pass++;
        index = sectionStart;
        afterEnding = false;
        continue;
      }
      jumps.delete(index);
      sectionStart = index + 1;
      pass = 1;
    }
    index++;
  }
  return order.length > 0 ? order : linear;
}

export function buildPlaybackTimeline(track: ScoreTrack, { repeats = true }: TimelineOptions = {}): PlaybackTimeline {
  const order = repeats ? playingOrder(track.measures) : track.measures.map((_, index) => ({ index, pass: 1 }));
  let quarters = 0;
  const entries = order.flatMap(({ index, pass }) => {
    const measure = track.measures[index];
    if (!measure) return [];
    const duration = 4 * measure.timeSignature.beats / measure.timeSignature.unit;
    const entry = { measure, pass, start: quarters, duration };
    quarters += duration;
    return [entry];
  });
  const tempoPoints = [{ quarter: 0, bpm: 120 }, ...entries.flatMap((entry) =>
    track.tempos
      .filter((tempo) => tempo.measure === entry.measure.index)
      .map((tempo) => ({ quarter: entry.start + tempo.position, bpm: tempo.bpm })),
  )].sort((a, b) => a.quarter - b.quarter);
  let previousQuarter = 0;
  let seconds = 0;
  let bpm = 120;
  const segments = tempoPoints.map((point) => {
    seconds += (point.quarter - previousQuarter) * 60 / bpm;
    previousQuarter = point.quarter;
    bpm = point.bpm;
    return { ...point, seconds };
  });
  function secondsAt(quarter: number): number {
    let segment = { quarter: 0, seconds: 0, bpm: 120 };
    for (const candidate of segments) {
      if (candidate.quarter > quarter) break;
      segment = candidate;
    }
    return segment.seconds + (quarter - segment.quarter) * 60 / segment.bpm;
  }

  const notes: PlaybackNote[] = [];
  const clicks: PlaybackClick[] = [];
  const previousNotes = new Map<number, Map<string, PlaybackNote>>();
  const measures: PlaybackMeasure[] = entries.map(({ measure, pass, start: measureStart, duration }) => {
    const start = secondsAt(measureStart);
    const end = secondsAt(measureStart + duration);
    const pulses = measurePulses(measure.timeSignature);
    for (let pulse = 0; pulse < pulses; pulse++) {
      clicks.push({ time: secondsAt(measureStart + duration * pulse / pulses), accent: pulse === 0 });
    }
    let hasOnset = false;
    for (const [voiceIndex, voice] of measure.voices.entries()) {
      let previous = previousNotes.get(voiceIndex) ?? new Map<string, PlaybackNote>();
      const graceOffsets = new Map<number, number>();
      for (const beat of voice.beats) {
        if (beat.kind === "rest") {
          previous.clear();
          continue;
        }
        const position = (value: number) => beat.tuplet === null ? swingPosition(value, measure.tripletFeel) : value;
        const onset = secondsAt(measureStart + position(beat.start));
        const noteEnd = Math.min(end, secondsAt(measureStart + position(beat.start + beat.duration)));
        const graceCount = voice.beats.filter((item) => item.grace && item.start === beat.start).length;
        const main = voice.beats.find((item) => !item.grace && item.start === beat.start);
        const available = main ? secondsAt(measureStart + position(main.start + main.duration)) - onset : 0.12;
        const graceDuration = Math.min(0.06, available / Math.max(2, graceCount * 2));
        const graceOffset = graceOffsets.get(beat.start) ?? 0;
        const noteStart = Math.min(end, onset + (beat.grace ? graceOffset : graceCount * graceDuration));
        const noteDuration = beat.grace ? Math.min(graceDuration, end - noteStart) : noteEnd - noteStart;
        if (beat.grace) graceOffsets.set(beat.start, graceOffset + graceDuration);
        if (noteDuration <= 0) continue;
        const current = new Map<string, PlaybackNote>();
        for (const note of beat.notes) {
          const key = `${note.kind}:${note.midi}`;
          const tied = previous.get(key);
          if (!beat.grace && note.tie && tied && Math.abs(tied.start + tied.duration - noteStart) < 0.00001) {
            tied.duration += noteDuration;
            current.set(key, tied);
          } else {
            const event = { kind: note.kind, midi: note.midi, start: noteStart, duration: noteDuration };
            notes.push(event);
            current.set(key, event);
            hasOnset = true;
          }
        }
        if (!beat.grace) previous = current;
      }
      previousNotes.set(voiceIndex, previous);
    }
    return { number: measure.number, index: measure.index, pass, start, duration: end - start, pulses, hasOnset, sounding: hasOnset };
  });
  notes.sort((a, b) => a.start - b.start);
  // Held notes (ties) make later bars "sounding" even without an onset.
  for (const note of notes) {
    const end = note.start + note.duration;
    for (let index = measureIndexAt(measures, note.start); index >= 0 && index < measures.length; index++) {
      const measure = measures[index];
      if (!measure || measure.start >= end - 1e-6) break;
      measure.sounding = true;
    }
  }
  return { notes, measures, clicks, duration: secondsAt(quarters) };
}

/** Index (in playing order) of the bar containing `position`; clamps to the ends. */
export function measureIndexAt(measures: readonly PlaybackMeasure[], position: number): number {
  if (measures.length === 0) return -1;
  let low = 0;
  let high = measures.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if ((measures[middle]?.start ?? 0) <= position + 1e-9) low = middle;
    else high = middle - 1;
  }
  return low;
}

export function playbackMeasureAt(timeline: PlaybackTimeline, position: number): PlaybackMeasure | undefined {
  return timeline.measures[measureIndexAt(timeline.measures, position)];
}

export function formatPlaybackTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
