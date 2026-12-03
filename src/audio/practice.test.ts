import { describe, expect, test } from "bun:test";
import type { Beat, Measure, ScoreTrack } from "../shared/model";
import {
  MAX_SPEED, MIN_SPEED, backToStartSeconds, clampMeasure, clampSpeed, countInFor, defaultLoopRange, extendLoop,
  firstNoteMeasure, loopSeconds, loopToTurnOn, nextNoteMeasure, normalizeLoop, playheadAt, resolveBarInput,
  resolveStartMeasure, resolveStartSeconds, sanitizeBarInput, secondsForMeasure, secondsForPlayhead, setLoopEdge,
  shiftClickLoop, stepSeconds, stepSpeed,
} from "./practice";
import { buildPlaybackTimeline } from "./timeline";

function note(start: number, duration = 1): Beat {
  return {
    kind: "notes", id: `n${start}`, start, duration, denominator: 4, dots: 0, tuplet: null,
    tupletStart: false, tupletStop: false, grace: false, beamStart: false, beamStop: false,
    notes: [{ kind: "pitch", midi: 60, tie: false }], lyric: null,
  };
}

function bar(number: number, beats: Beat[], overrides: Partial<Measure> = {}): Measure {
  return {
    index: number - 1, number, timeSignature: { beats: 4, unit: 4 }, marker: null,
    repeatStart: false, repeatCount: 0, alternateEndings: [], tripletFeel: null,
    voices: [{ beats }], ...overrides,
  };
}

function timelineOf(measures: Measure[]) {
  const track: ScoreTrack = {
    id: 0, name: "Voice", instrument: "Voice", isVocal: true, isPercussion: false, tuning: [],
    measures, tempos: [{ measure: 0, position: 0, bpm: 120 }], noteCount: 0, range: null,
  };
  return buildPlaybackTimeline(track);
}

/** 8 bars at 120 bpm (2 s each): rests in 1–3, notes in 4, rest 5, notes 6, rests 7–8. */
const song = timelineOf([
  bar(1, []), bar(2, []), bar(3, []), bar(4, [note(0)]), bar(5, []), bar(6, [note(2)]), bar(7, []), bar(8, []),
]);

describe("playhead mapping", () => {
  test("bar + fraction from seconds and back", () => {
    expect(playheadAt(song, 0)).toEqual({ measure: 1, fraction: 0 });
    expect(playheadAt(song, 7)).toEqual({ measure: 4, fraction: 0.5 });
    expect(playheadAt(song, 16)).toEqual({ measure: 8, fraction: 1 });
    expect(secondsForMeasure(song, 6)).toBe(10);
    expect(secondsForMeasure(song, 99)).toBeNull();
    expect(secondsForPlayhead(song, { measure: 4, fraction: 0.5 })).toBe(7);
  });

  test("clamps bar numbers to the part", () => {
    expect(clampMeasure(song, 0)).toBe(1);
    expect(clampMeasure(song, 999)).toBe(8);
    expect(clampMeasure(song, 4.4)).toBe(4);
  });

  test("with repeats, a bar resolves to the occurrence nearest the playhead", () => {
    const repeated = timelineOf([bar(1, [note(0)], { repeatStart: true }), bar(2, [], { repeatCount: 2 }), bar(3, [])]);
    expect(secondsForMeasure(repeated, 1, 0)).toBe(0);
    expect(secondsForMeasure(repeated, 1, 6.5)).toBe(4);
    expect(playheadAt(repeated, 5)).toEqual({ measure: 1, fraction: 0.5 });
  });
});

describe("rests and first note", () => {
  test("finds the first bar with a note", () => {
    expect(firstNoteMeasure(song)?.number).toBe(4);
    expect(firstNoteMeasure(timelineOf([bar(1, [])]))).toBeNull();
  });

  test("offers the next note only inside a run of two or more silent bars", () => {
    expect(nextNoteMeasure(song, 0)?.number).toBe(4);
    expect(nextNoteMeasure(song, 5)?.number).toBe(4);
    expect(nextNoteMeasure(song, 6)).toBeNull(); // bar 4 has notes
    expect(nextNoteMeasure(song, 8)).toBeNull(); // bar 5 is a single rest bar
    expect(nextNoteMeasure(song, 13)).toBeNull(); // bars 7–8 rest until the end: nothing to skip to
  });
});

describe("smart start", () => {
  const base = { timeline: song, position: 0, userSet: false, ended: false, loop: null, visibleMeasure: null };

  test("an untouched playhead starts at the first note", () => {
    expect(resolveStartSeconds(base)).toBe(6);
  });

  test("a playhead placed by the user is respected, even in rests", () => {
    expect(resolveStartSeconds({ ...base, userSet: true, position: 2 })).toBe(2);
  });

  test("a scrolled reader starts at the first visible line, but never before the first note", () => {
    expect(resolveStartSeconds({ ...base, visibleMeasure: 6 })).toBe(10);
    expect(resolveStartSeconds({ ...base, visibleMeasure: 2 })).toBe(6);
  });

  test("after the end, Play starts again from the first note", () => {
    expect(resolveStartSeconds({ ...base, userSet: true, ended: true, position: 16 })).toBe(6);
  });

  test("a loop starts at its first bar unless the playhead is already inside it", () => {
    const loop = { start: 5, end: 6 };
    expect(resolveStartSeconds({ ...base, loop })).toBe(8);
    expect(resolveStartSeconds({ ...base, loop, userSet: true, position: 11 })).toBe(11);
    expect(resolveStartSeconds({ ...base, loop, userSet: true, position: 1 })).toBe(8);
  });

  test("the Play label's bar comes from the same decision as Play itself", () => {
    expect(resolveStartMeasure(base)).toEqual({ measure: 4, reason: "first-note" });
    // Scrolled so the top line starts at bar 6: Play starts there, and says so.
    expect(resolveStartMeasure({ ...base, visibleMeasure: 6 })).toEqual({ measure: 6, reason: "visible" });
    expect(resolveStartMeasure({ ...base, visibleMeasure: 2 })).toEqual({ measure: 4, reason: "first-note" });
    expect(resolveStartMeasure({ ...base, userSet: true, position: 3 })).toEqual({ measure: 2, reason: "resume" });
    expect(resolveStartMeasure({ ...base, userSet: true, ended: true, position: 16 })).toEqual({ measure: 4, reason: "replay" });
    expect(resolveStartMeasure({ ...base, loop: { start: 5, end: 6 } })).toEqual({ measure: 5, reason: "loop" });
    expect(resolveStartMeasure({ ...base, timeline: { notes: [], measures: [], clicks: [], duration: 0 } })).toBeNull();
    // Every context: the label bar is the bar containing the start position.
    for (const context of [base, { ...base, visibleMeasure: 6 }, { ...base, userSet: true, position: 9 }, { ...base, loop: { start: 6, end: 7 } }]) {
      expect(resolveStartMeasure(context)?.measure).toBe(playheadAt(song, resolveStartSeconds(context)).measure);
    }
  });

  test("back to start goes to the loop start, the first note, then the very beginning", () => {
    expect(backToStartSeconds(song, 11, { start: 5, end: 6 })).toBe(8);
    expect(backToStartSeconds(song, 11, null)).toBe(6);
    expect(backToStartSeconds(song, 6, null)).toBe(0);
  });
});

describe("bar steps", () => {
  test("next and previous bars land on bar starts and clamp at the ends", () => {
    expect(stepSeconds(song, 6.2, 1)).toBe(8);
    expect(stepSeconds(song, 6.2, -1)).toBe(4);
    expect(stepSeconds(song, 0, -1)).toBe(0);
    expect(stepSeconds(song, 15, 3)).toBe(14);
  });

  test("stepping back from well inside a bar returns to its start first", () => {
    expect(stepSeconds(song, 7, -1)).toBe(6);
  });
});

describe("loops", () => {
  test("loop seconds cover whole bars, in either order", () => {
    expect(loopSeconds(song, { start: 4, end: 6 })).toEqual({ start: 6, end: 12 });
    expect(loopSeconds(song, { start: 6, end: 4 })).toEqual({ start: 6, end: 12 });
    expect(loopSeconds(song, { start: 5, end: 5 })).toEqual({ start: 8, end: 10 });
  });

  test("normalises loops to existing bars", () => {
    expect(normalizeLoop(song, { start: 9, end: 3 })).toEqual({ start: 3, end: 8 });
    expect(normalizeLoop(song, null)).toBeNull();
  });

  test("shift-click outside a loop moves the edge on that side; inside, the nearer edge", () => {
    expect(extendLoop({ start: 4, end: 7 }, 2)).toEqual({ start: 2, end: 7 });
    expect(extendLoop({ start: 4, end: 7 }, 9)).toEqual({ start: 4, end: 9 });
    expect(extendLoop({ start: 13, end: 16 }, 14)).toEqual({ start: 14, end: 16 });
    expect(extendLoop({ start: 13, end: 16 }, 15)).toEqual({ start: 13, end: 15 });
    expect(extendLoop({ start: 4, end: 8 }, 6)).toEqual({ start: 4, end: 6 }); // tie → end
    expect(extendLoop({ start: 5, end: 5 }, 5)).toEqual({ start: 5, end: 5 });
  });

  test("shift-click anchors on the bar the user picked, never on the playhead", () => {
    // Fresh song: shift-click 20, then 23 → 20–20, then 20–23.
    const first = shiftClickLoop(null, null, 20);
    expect(first.loop).toEqual({ start: 20, end: 20 });
    expect(shiftClickLoop(first.loop, first.anchor, 23).loop).toEqual({ start: 20, end: 23 });
    // Plain click on 20 (anchor), then shift-click 23 → 20–23; backwards works too.
    expect(shiftClickLoop(null, 20, 23)).toEqual({ loop: { start: 20, end: 23 }, anchor: null });
    expect(shiftClickLoop(null, 23, 13)).toEqual({ loop: { start: 13, end: 23 }, anchor: null });
    // With a loop the anchor is irrelevant.
    expect(shiftClickLoop({ start: 13, end: 16 }, 40, 14).loop).toEqual({ start: 14, end: 16 });
  });

  test("Start at / End at bar N set one edge and push the other along", () => {
    expect(setLoopEdge(null, "start", 9)).toEqual({ start: 9, end: 9 });
    expect(setLoopEdge({ start: 9, end: 9 }, "end", 16)).toEqual({ start: 9, end: 16 });
    expect(setLoopEdge({ start: 9, end: 16 }, "start", 20)).toEqual({ start: 20, end: 20 });
    expect(setLoopEdge({ start: 9, end: 16 }, "end", 4)).toEqual({ start: 4, end: 4 });
    expect(setLoopEdge({ start: 9, end: 16 }, "start", 12)).toEqual({ start: 12, end: 16 });
  });

  test("one default loop: the section when 2–16 bars, otherwise 4 bars from the playhead", () => {
    const sections = [1, 9, 17, 49];
    expect(defaultLoopRange(sections, 83, 12)).toEqual({ start: 9, end: 16 });
    expect(defaultLoopRange(sections, 83, 30)).toEqual({ start: 30, end: 33 }); // 32-bar section
    expect(defaultLoopRange(sections, 83, 81)).toEqual({ start: 81, end: 83 }); // clamps at the end
    expect(defaultLoopRange([], 83, 5)).toEqual({ start: 5, end: 8 });
    expect(defaultLoopRange([10], 83, 5)).toEqual({ start: 5, end: 8 }); // before the first mark
    expect(defaultLoopRange([82], 83, 83)).toEqual({ start: 82, end: 83 }); // last section, 2 bars
  });

  test("turning the loop on reuses the last loop while the playhead is inside it", () => {
    const fallback = { start: 30, end: 33 };
    expect(loopToTurnOn({ start: 9, end: 16 }, 12, fallback)).toEqual({ start: 9, end: 16 });
    expect(loopToTurnOn({ start: 9, end: 16 }, 30, fallback)).toBe(fallback);
    expect(loopToTurnOn(null, 12, fallback)).toBe(fallback);
  });
});

describe("bar field", () => {
  test("keeps the digits before the first non-digit", () => {
    expect(sanitizeBarInput("12.5")).toBe("12");
    expect(sanitizeBarInput("12a3")).toBe("12");
    expect(sanitizeBarInput("123456")).toBe("1234");
    expect(sanitizeBarInput("abc")).toBe("");
  });

  test("clamps to the part and snaps to an existing bar", () => {
    const numbers = [1, 2, 3, 5, 6, 10];
    expect(resolveBarInput("999", numbers)).toBe(10);
    expect(resolveBarInput("0", numbers)).toBe(1);
    expect(resolveBarInput("4", numbers)).toBe(3); // gap: tie → earlier bar
    expect(resolveBarInput("8", numbers)).toBe(6);
    expect(resolveBarInput("12.5", numbers)).toBe(10);
    expect(resolveBarInput("", numbers)).toBeNull();
    expect(resolveBarInput("5", [])).toBeNull();
  });
});

describe("speed and count-in", () => {
  test("one speed range for every control: 40–125 % in 5 % steps", () => {
    expect([MIN_SPEED, MAX_SPEED]).toEqual([0.4, 1.25]);
    expect(clampSpeed(0.72)).toBe(0.7);
    expect(clampSpeed(0.1)).toBe(0.4);
    expect(clampSpeed(3)).toBe(1.25);
    expect(clampSpeed(Number.NaN)).toBe(1);
    expect(stepSpeed(1, -1)).toBe(0.95);
    expect(stepSpeed(0.7, 2)).toBe(0.8);
    expect(stepSpeed(0.85, -1)).toBe(0.8);
    expect(stepSpeed(0.85, 1)).toBe(0.9);
    expect(stepSpeed(0.4, -1)).toBe(0.4);
    expect(stepSpeed(1.25, 1)).toBe(1.25);
    // Thirteen presses of − from 100 % stop at the floor, and + walks back up in 5 % steps.
    let speed = 1;
    for (let press = 0; press < 13; press++) speed = stepSpeed(speed, -1);
    expect(speed).toBe(0.4);
    expect(stepSpeed(speed, 1)).toBe(0.45);
  });

  test("count-in is one bar of the starting bar's meter, stretched by speed", () => {
    expect(countInFor(song, 6, 1)).toEqual({ beats: 4, beatSeconds: 0.5 });
    expect(countInFor(song, 6, 0.5)).toEqual({ beats: 4, beatSeconds: 1 });
    const compound = timelineOf([bar(1, [note(0)], { timeSignature: { beats: 6, unit: 8 } })]);
    expect(countInFor(compound, 0, 1)).toEqual({ beats: 2, beatSeconds: 0.75 });
  });
});
