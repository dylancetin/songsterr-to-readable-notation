import { describe, expect, test } from "bun:test";
import type { Beat, Measure } from "../shared/model";
import {
  SPACING, balancedRows, beamGroups, buildCells, cellWidth, computeTrackPlan, contourBaseline, describeMeasure, describeMultiRest,
  formatBeats, layoutLanes, layoutLyrics, layoutMeasure, layoutSystems, octaveBoundaries, positionName, rhythmFor, spokenPitch,
  splitMeasure, tempoMarks, tieInfo, tieLinks, tupletGroups, waterFill, xAtTime,
  MIN_BEAT_RATIO, chordRepeatIds, contourStep, diatonicStep, fillRow, headerMetrics, multiRestCaption, octaveGuides, registerJumps,
  stretchMeasure, beatLength, MIN_FIT_SCALE_PRINT,
} from "./score-layout";
import type { ScoreCell, SystemLayout } from "./score-layout";

function note(id: string, start: number, denominator = 4, overrides: Partial<Extract<Beat, { kind: "notes" }>> = {}): Beat {
  return {
    kind: "notes", id, start: start * 4, duration: 4 / denominator, denominator,
    dots: 0, tuplet: null, tupletStart: false, tupletStop: false, grace: false, beamStart: false, beamStop: false,
    notes: [{ kind: "pitch", midi: 60, tie: false }], lyric: null, ...overrides,
    ...(overrides.duration !== undefined ? { duration: overrides.duration * 4 } : {}),
  };
}

function rest(id: string, start: number, duration: number, denominator = 4): Beat {
  return {
    kind: "rest", id, start: start * 4, duration: duration * 4, denominator, dots: 0,
    tuplet: null, tupletStart: false, tupletStop: false, grace: false, beamStart: false, beamStop: false,
  };
}

function measure(number: number, voices: Beat[][], overrides: Partial<Measure> = {}): Measure {
  return {
    index: number - 1, number, timeSignature: { beats: 4, unit: 4 }, marker: null,
    repeatStart: false, repeatCount: 0, alternateEndings: [], tripletFeel: null,
    voices: voices.map((beats) => ({ beats })), ...overrides,
  };
}

function layout(source: Measure, previous?: Measure) {
  return layoutMeasure({ measure: source, previous, transpose: 0, accidentalStyle: "sharps" });
}

/** A bar as drawn on a line with room to spare: justification evens its beats first. */
function roomy(source: Measure, previous?: Measure) {
  const natural = layout(source, previous);
  return stretchMeasure(natural, natural.width + 600);
}

describe("rhythmic groups", () => {
  test("groups compound eighths in threes and breaks beams at rests", () => {
    const source = measure(1, [[
      note("a", 0, 8), note("b", 1 / 8, 8), note("c", 2 / 8, 8),
      note("d", 3 / 8, 8), rest("r", 4 / 8, 1 / 8, 8), note("e", 5 / 8, 8),
    ]], { timeSignature: { beats: 6, unit: 8 } });
    const placed = layout(source).voices[0]?.beats ?? [];
    expect(beamGroups(placed, source).map((group) => group.map((item) => item.beat.id))).toEqual([["a", "b", "c"]]);
  });

  test("honors explicit beam boundaries across metrical beats and separates new groups", () => {
    const source = measure(1, [[
      note("a", 1 / 8, 8, { beamStart: true }), note("b", 2 / 8, 8, { beamStop: true }),
      note("c", 3 / 8, 8, { beamStart: true }), note("d", 4 / 8, 8, { beamStop: true }),
    ]]);
    expect(beamGroups(layout(source).voices[0]?.beats ?? [], source).map((group) => group.map((item) => item.beat.id)))
      .toEqual([["a", "b"], ["c", "d"]]);
  });

  test("does not beam across a timing gap or grace note", () => {
    const source = measure(1, [[note("a", 0, 16), note("b", 2 / 16, 16),
      note("g", 3 / 16, 16, { grace: true }), note("c", 3 / 16, 16)]]);
    expect(beamGroups(layout(source).voices[0]?.beats ?? [], source)).toEqual([]);
  });

  test("splits a run of six triplets into two brackets, including rests", () => {
    const beats = Array.from({ length: 6 }, (_, index) => note(`t${index}`, index / 12, 8, { duration: 1 / 12, tuplet: 3 }));
    const placed = layout(measure(1, [beats])).voices[0]?.beats ?? [];
    expect(tupletGroups(placed).map((group) => group.beats.length)).toEqual([3, 3]);
    const withRest = placed.map((placed, index) => index === 1 ? {
      ...placed, beat: { ...rest("tr", 1 / 12, 1 / 12, 8), tuplet: 3 },
    } : placed);
    expect(tupletGroups(withRest).map((group) => group.beats.length)).toEqual([3, 3]);
  });

  test("lead vocal bar 15 brackets the half rest plus quarter separately from the next three quarters", () => {
    const source = measure(15, [[
      { ...rest("0:14:0:0", 0, 1 / 3, 2), tuplet: 3, tupletStart: true },
      note("0:14:0:1", 1 / 3, 4, { duration: 1 / 6, tuplet: 3, tupletStop: true, notes: [{ kind: "pitch", midi: 64, tie: false }] }),
      note("0:14:0:2", 1 / 2, 4, { duration: 1 / 6, tuplet: 3, tupletStart: true, notes: [{ kind: "pitch", midi: 64, tie: false }] }),
      note("0:14:0:3", 2 / 3, 4, { duration: 1 / 6, tuplet: 3, notes: [{ kind: "pitch", midi: 63, tie: false }] }),
      note("0:14:0:4", 5 / 6, 4, { duration: 1 / 6, tuplet: 3, tupletStop: true, notes: [{ kind: "pitch", midi: 64, tie: false }] }),
    ]]);
    const placed = layout(source).voices[0]?.beats ?? [];
    const expected = [["0:14:0:0", "0:14:0:1"], ["0:14:0:2", "0:14:0:3", "0:14:0:4"]];
    expect(tupletGroups(placed).map((group) => group.beats.map((item) => item.beat.id))).toEqual(expected);
    const unmarked = placed.map((placed) => ({ ...placed, beat: { ...placed.beat, tupletStart: false, tupletStop: false } }));
    expect(tupletGroups(unmarked).map((group) => group.beats.map((item) => item.beat.id))).toEqual(expected);
  });

  test("explicit tuplet boundaries override inferred spans and support mixed subdivisions", () => {
    const beats = [
      note("a", 0, 8, { duration: 1 / 12, tuplet: 3, tupletStart: true }),
      note("b", 1 / 12, 8, { duration: 1 / 12, tuplet: 3 }),
      note("c", 1 / 6, 16, { duration: 1 / 24, tuplet: 3 }),
      note("d", 5 / 24, 16, { duration: 1 / 24, tuplet: 3, tupletStop: true }),
      note("e", 1 / 4, 8, { duration: 1 / 12, tuplet: 3, tupletStart: true }),
      note("f", 1 / 3, 8, { duration: 1 / 12, tuplet: 3, tupletStop: true }),
    ];
    const placed = layout(measure(1, [beats])).voices[0]?.beats ?? [];
    expect(tupletGroups(placed).map((group) => group.beats.map((item) => item.beat.id)))
      .toEqual([["a", "b", "c", "d"], ["e", "f"]]);
    const unmarked = placed.slice(0, 4).map((placed) => ({ ...placed, beat: { ...placed.beat, tupletStart: false, tupletStop: false } }));
    expect(tupletGroups(unmarked).map((group) => group.beats.length)).toEqual([4]);
  });

  test("counts dotted written durations and separates timing gaps", () => {
    const beats = [note("a", 0, 8, { duration: 1 / 8, dots: 1, tuplet: 3 }),
      note("b", 1 / 8, 8, { duration: 1 / 8, dots: 1, tuplet: 3 }),
      note("c", 1 / 2, 8, { duration: 1 / 12, tuplet: 3 })];
    expect(tupletGroups(layout(measure(1, [beats])).voices[0]?.beats ?? []).map((group) => group.beats.map((item) => item.beat.id)))
      .toEqual([["a", "b"], ["c"]]);
  });

  test("distinguishes whole and half from quarter, eighth, and sixteenth rhythms", () => {
    expect([1, 2, 4, 8, 16].map(rhythmFor)).toEqual([
      { kind: "whole" }, { kind: "half" }, { kind: "stem", flags: 0 },
      { kind: "stem", flags: 1 }, { kind: "stem", flags: 2 },
    ]);
  });
});

describe("ties and readable pitches", () => {
  test("ties flagged destinations across measures but preserves repeated attacks", () => {
    const source = measure(1, [[note("origin", 3 / 4)]]);
    const destination = measure(2, [[
      note("tied", 0, 4, { notes: [{ kind: "pitch", midi: 60, tie: true }] }),
      note("attack", 1 / 4), note("tiedAgain", 2 / 4, 4, { notes: [{ kind: "pitch", midi: 60, tie: true }] }),
    ]]);
    expect(tieLinks({ measures: [source, destination] }).map((link) => [link.from.beatId, link.to.beatId]))
      .toEqual([["origin", "tied"], ["attack", "tiedAgain"]]);
  });

  test("matches individual chord pitches and never ties across rests or missing voices", () => {
    const a = note("a", 0, 4, { notes: [{ kind: "pitch", midi: 60, tie: false }, { kind: "pitch", midi: 67, tie: false }] });
    const b = note("b", 1 / 4, 4, { notes: [{ kind: "pitch", midi: 60, tie: true }, { kind: "pitch", midi: 64, tie: true }] });
    const c = note("c", 3 / 4, 4, { notes: [{ kind: "pitch", midi: 60, tie: true }] });
    const links = tieLinks({ measures: [measure(1, [[a, b, rest("r", 2 / 4, 1 / 4), c]])] });
    expect(links).toHaveLength(1);
    expect(links[0]?.from.noteIndex).toBe(1);
    expect(links[0]?.to.noteIndex).toBe(1);
    expect(tieLinks({ measures: [measure(1, [[note("end", 3 / 4)]]), measure(2, [[]]), measure(3, [[b]])] })).toEqual([]);
  });

});

function pitched(id: string, start: number, denominator: number, midi: number, overrides: Partial<Extract<Beat, { kind: "notes" }>> = {}) {
  return note(id, start, denominator, { notes: [{ kind: "pitch", midi, tie: false }], ...overrides });
}

function track(measures: Measure[], extra: { isPercussion?: boolean; tempos?: { measure: number; position: number; bpm: number }[] } = {}) {
  return { measures, isPercussion: extra.isPercussion ?? false, tempos: extra.tempos ?? [{ measure: 0, position: 0, bpm: 100 }] };
}

const close = (value: number, expected: number) => expect(Math.abs(value - expected)).toBeLessThan(0.01);

describe("beat-true spacing", () => {
  test("a bar of quarters is an even ruler and an eighth gets exactly half a beat", () => {
    const quarters = layout(measure(1, [[note("a", 0), note("b", 1 / 4), note("c", 2 / 4), note("d", 3 / 4)]]));
    const xs = quarters.voices[0]!.beats.map((placed) => placed.x);
    const beat = xs[1]! - xs[0]!;
    close(xs[2]! - xs[1]!, beat);
    close(xs[3]! - xs[2]!, beat);
    expect(beat).toBeGreaterThanOrEqual(SPACING.regular.beatMin);
    // No trailing dead space: the bar's content ends one beat after the last onset.
    close(quarters.contentEnd - xs[3]!, beat);

    const mixed = roomy(measure(2, [[note("q", 0), note("e1", 1 / 4, 8), note("e2", 3 / 8, 8), note("h", 2 / 4, 2)]]));
    const [q, e1, e2, h] = mixed.voices[0]!.beats.map((placed) => placed.x);
    const mixedBeat = e1! - q!;
    close(e2! - e1!, mixedBeat / 2);
    close(h! - e2!, mixedBeat / 2);
    close(mixed.contentEnd - h!, mixedBeat * 2);
  });

  test("dotted rhythms keep time proportions", () => {
    const result = roomy(measure(1, [[note("d", 0, 4, { dots: 1, duration: 3 / 8 }), note("e", 3 / 8, 8), note("h", 2 / 4, 2)]]));
    const [d, e, h] = result.voices[0]!.beats.map((placed) => placed.x);
    close((e! - d!) / (h! - d!), 0.75);
  });

  test("a crowded beat widens, but no beat is narrower than MIN_BEAT_RATIO of the widest (RS5)", () => {
    const sixteenths = Array.from({ length: 8 }, (_, index) => pitched(`s${index}`, 1 / 4 + index / 32, 32, 61));
    const source = measure(1, [[note("a", 0), ...sixteenths, note("c", 2 / 4), note("d", 3 / 4)]]);
    const result = layout(source);
    const widths = result.slots.map((slot) => slot.width);
    expect(widths[1]!).toBeGreaterThan(widths[0]!);
    close(widths[0]!, widths[1]! * MIN_BEAT_RATIO);
    close(widths[0]!, widths[2]!);
    close(widths[2]!, widths[3]!);
    // Linear inside the crowded beat.
    const xs = result.voices[0]!.beats.slice(1, 9).map((placed) => placed.x);
    for (let index = 2; index < xs.length; index++) close(xs[index]! - xs[index - 1]!, xs[1]! - xs[0]!);
    // Justifying evens the narrow beats first; with enough room every beat is equal.
    const some = stretchMeasure(result, result.width + 20);
    expect(some.slots[1]!.width).toBeCloseTo(widths[1]!, 5);
    expect(some.slots[0]!.width).toBeGreaterThan(widths[0]!);
    const even = stretchMeasure(result, result.width + 400).slots.map((slot) => slot.width);
    for (const width of even) close(width, even[0]!);
    // Notes move with their beat.
    const stretched = stretchMeasure(result, result.width + 400);
    for (const placed of stretched.voices[0]!.beats) close(placed.x, xAtTime(stretched, placed.beat.start));
  });

  test("reserves room for lyrics and wide labels; compact density is narrower", () => {
    const source = measure(1, [[
      note("a", 0, 16, { lyric: { kind: "syllable", text: "remember", hyphen: true } }),
      note("b", 1 / 16, 16, { lyric: { kind: "syllable", text: "everything", hyphen: false } }),
    ]]);
    const result = layout(source);
    const [first, next] = result.voices[0]!.beats;
    expect(next!.x - first!.x).toBeGreaterThan(80);
    const hidden = layoutMeasure({ measure: source, transpose: 0, accidentalStyle: "sharps", showLyrics: false });
    expect(result.width).toBeGreaterThan(hidden.width);
    expect(xAtTime(result, 0)).toBe(first!.x);
    const compact = layoutMeasure({ measure: source, transpose: 0, accidentalStyle: "sharps", density: "compact" });
    expect(compact.width).toBeLessThan(result.width);
  });

  test("aligns simultaneous voices and keeps grace notes before the main attack", () => {
    const source = measure(1, [
      [note("a", 0, 16), note("b", 1 / 16, 16), note("c", 2 / 16, 16)],
      [note("d", 0, 8, { notes: [{ kind: "pitch", midi: -11, tie: false }] }), note("e", 2 / 16, 8)],
    ]);
    const result = layout(source);
    expect(result.voices[0]?.beats[0]?.x).toBe(result.voices[1]?.beats[0]?.x);
    expect(result.voices[0]?.beats[2]?.x).toBe(result.voices[1]?.beats[1]?.x);
    const graces = layout(measure(1, [
      [note("grace1", 0, 16, { grace: true }), note("grace2", 0, 16, { grace: true }), note("main", 0)],
      [note("other", 0)],
    ]));
    const beats = graces.voices[0]!.beats;
    expect(beats[0]!.x).toBeLessThan(beats[1]!.x);
    expect(beats[1]!.x + beats[1]!.labelWidth / 2).toBeLessThan(beats[2]!.x - beats[2]!.labelWidth / 2);
    expect(beats[2]!.x).toBe(graces.voices[1]!.beats[0]!.x);
  });

  test("detects whole-bar rests and meter changes", () => {
    const intro = measure(1, [[rest("intro", 0, 1, 1)]]);
    expect(layout(intro).fullRest).toBe(true);
    expect(layout(measure(2, [[]]), intro).fullRest).toBe(true);
    expect(layout(measure(3, [[rest("short", 0, 1 / 4)]]), intro).fullRest).toBe(false);
    expect(layout(measure(4, [[]]), intro).showMeter).toBe(false);
    expect(layout(measure(5, [[]], { timeSignature: { beats: 6, unit: 8 } }), intro).showMeter).toBe(true);
  });

  test("compound meters count dotted-quarter beats", () => {
    const result = layout(measure(1, [[note("a", 0, 8), note("b", 1 / 8, 8), note("c", 2 / 8, 8), note("d", 3 / 8, 8)]],
      { timeSignature: { beats: 6, unit: 8 } }));
    expect(result.slots).toHaveLength(2);
    close(result.slots[0]!.duration, 1.5);
  });
});

describe("multi-bar rests", () => {
  const restBar = (number: number, overrides: Partial<Measure> = {}) => measure(number, [[rest(`r${number}`, 0, 1, 1)]], overrides);
  const playBar = (number: number, overrides: Partial<Measure> = {}) => measure(number, [[note(`n${number}`, 0, 1)]], overrides);
  const cells = (measures: Measure[], options: { collapseRests?: boolean; tempos?: { measure: number; position: number; bpm: number }[] } = {}) =>
    buildCells({ track: track(measures, { tempos: options.tempos }), transpose: 0, accidentalStyle: "sharps", collapseRests: options.collapseRests });
  const summary = (list: ScoreCell[]) => list.map((cell) => cell.kind === "multirest" ? `${cell.first}-${cell.last}` : String(cell.first));

  test("collapses runs of two or more empty bars and keeps single empty bars", () => {
    const result = cells([restBar(1), restBar(2), restBar(3), playBar(4), restBar(5), playBar(6), restBar(7), restBar(8)]);
    expect(summary(result)).toEqual(["1-3", "4", "5", "6", "7-8"]);
    expect(cells([restBar(1), restBar(2)], { collapseRests: false })).toHaveLength(2);
  });

  test("breaks runs at section markers, meter changes and printed tempo changes", () => {
    const result = cells([
      restBar(1), restBar(2), restBar(3, { marker: "Verse" }), restBar(4),
      restBar(5, { timeSignature: { beats: 3, unit: 4 } }), restBar(6, { timeSignature: { beats: 3, unit: 4 } }),
      restBar(7, { timeSignature: { beats: 3, unit: 4 } }), restBar(8, { timeSignature: { beats: 3, unit: 4 } }),
    ], { tempos: [{ measure: 0, position: 0, bpm: 100 }, { measure: 6, position: 0, bpm: 140 }] });
    expect(summary(result)).toEqual(["1-2", "3-4", "5-6", "7-8"]);
    const marked = result[1];
    expect(marked?.header.marker).toBe("Verse");
    expect(result[3]?.header.tempo).toBe(140);
  });

  test("repeat structure is never hidden inside a multi-bar rest", () => {
    expect(summary(cells([restBar(1), restBar(2, { repeatStart: true }), restBar(3), restBar(4, { repeatCount: 2 })])))
      .toEqual(["1", "2", "3", "4"]);
  });

  test("small tempo drifts are not printed; real changes are", () => {
    const marks = tempoMarks({ tempos: [{ measure: 0, position: 0, bpm: 114 }, { measure: 4, position: 0, bpm: 115 },
      { measure: 5, position: 0, bpm: 116 }, { measure: 31, position: 0, bpm: 119 }, { measure: 35, position: 0, bpm: 116 }] });
    expect([...marks.entries()]).toEqual([[31, 119], [35, 116]]);
  });
});

describe("line breaking", () => {
  const sized = (number: number, width: number, marker: string | null = null): ScoreCell => {
    const base = layout(measure(number, [[note(`n${number}`, 0)]], { marker }));
    const stretched = { ...base, width, contentEnd: width - 8 };
    return { kind: "bar", key: `m${number}`, first: number, last: number, layout: stretched,
      header: { marker, feel: null, tempo: null, endings: [], repeatCount: 0 } };
  };
  const numbers = (systems: SystemLayout[]) => systems.map((system) => system.cells.map(({ cell }) => cell.first));

  test("balances rows instead of greedy filling", () => {
    expect(balancedRows([200, 200, 200, 200, 200, 200], 1000, 4).map((row) => row.length)).toEqual([3, 3]);
    expect(balancedRows([300, 300, 300, 300, 300, 300, 300, 300], 1250, 4).map((row) => row.length)).toEqual([4, 4]);
  });

  test("sections start new lines, rows fill the width and nothing exceeds it", () => {
    const cells = [sized(1, 260), sized(2, 260), sized(3, 260, "Verse"), sized(4, 260), sized(5, 260), sized(6, 260), sized(7, 260)];
    const systems = layoutSystems({ cells, availableWidth: 1000, maxMeasures: 4 });
    expect(numbers(systems)).toEqual([[1, 2], [3, 4, 5], [6, 7]]);
    for (const system of systems) expect(system.width).toBeLessThanOrEqual(1000 + 0.01);
    expect(systems[1]!.width).toBeCloseTo(1000, 1);
    expect(systems[1]!.section).toBe("Verse");
  });

  test("short rows line up with the grid of full rows", () => {
    const cells = [sized(1, 200), sized(2, 200), sized(3, 200), sized(4, 200), sized(5, 200)];
    const systems = layoutSystems({ cells, availableWidth: 1000, maxMeasures: 4 });
    const widths = systems.map((system) => system.cells.map((placed) => Math.round(placed.width)));
    // 5 bars → 3 + 2; every bar in both rows has the same width.
    expect(widths.flat().every((width) => width === widths[0]![0])).toBe(true);
  });

  test("water-filling raises narrow bars first and hits the target exactly", () => {
    const filled = waterFill([100, 300, 120], 700);
    close(filled.reduce((sum, width) => sum + width, 0), 700);
    close(filled[0]!, filled[2]!);
    expect(filled[1]).toBe(300);
  });

  test("a bar wider than the sheet is split at beat boundaries without losing notes", () => {
    const dense = layout(measure(12, [Array.from({ length: 16 }, (_, index) => pitched(`n${index}`, index / 16, 16, 61 + (index % 3)))]));
    const parts = splitMeasure(dense, 340);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.width <= 340 + 0.01 || part.slots.length === 1)).toBe(true);
    const ids = parts.flatMap((part) => part.voices[0]!.beats.map((placed) => placed.beat.id));
    expect(ids).toEqual(dense.voices[0]!.beats.map((placed) => placed.beat.id));
    expect(parts.map((part) => part.segment.index)).toEqual(parts.map((_, index) => index));
    expect(parts[1]!.window.start).toBeCloseTo(parts[0]!.window.end, 5);
    const systems = layoutSystems({ cells: [{ kind: "bar", key: "m12", first: 12, last: 12, layout: dense,
      header: { marker: null, feel: null, tempo: null, endings: [], repeatCount: 0 } }], availableWidth: 340, maxMeasures: 4, minFitScale: 1 });
    expect(systems.length).toBe(parts.length);
    expect(systems.every((system) => system.width * system.fitScale <= 340 + 0.01)).toBe(true);
  });

  test("a slightly-too-wide bar is drawn smaller instead of split", () => {
    const cell = sized(1, 380);
    const systems = layoutSystems({ cells: [cell], availableWidth: 350, maxMeasures: 4 });
    expect(systems).toHaveLength(1);
    expect(systems[0]!.fitScale).toBeLessThan(1);
    expect(systems[0]!.width * systems[0]!.fitScale).toBeLessThanOrEqual(350 + 0.01);
  });

  test("rest-only sections may share a line", () => {
    const rests = buildCells({ track: track([
      measure(1, [[rest("a", 0, 1, 1)]], { marker: "Intro" }), measure(2, [[rest("b", 0, 1, 1)]]),
      measure(3, [[rest("c", 0, 1, 1)]], { marker: "Verse" }), measure(4, [[rest("d", 0, 1, 1)]]),
      measure(5, [[note("e", 0, 1)]], { marker: "Chorus" }),
    ]), transpose: 0, accidentalStyle: "sharps" });
    const systems = layoutSystems({ cells: rests, availableWidth: 1000, maxMeasures: 4 });
    expect(numbers(systems)).toEqual([[1, 3], [5]]);
    expect(systems[0]!.sections.map((section) => section.name)).toEqual(["Intro", "Verse"]);
  });
});

describe("lanes and contour", () => {
  const melody = [measure(1, [[pitched("a", 0, 4, 55), pitched("b", 1 / 4, 4, 60), pitched("c", 2 / 4, 4, 64), pitched("d", 3 / 4, 4, 72)]])];
  const geometry = (measures: Measure[], options: { lyrics?: boolean; percussion?: boolean } = {}) => {
    const plan = computeTrackPlan({ measures, isPercussion: options.percussion ?? false }, 0);
    const cells = buildCells({ track: track(measures, { isPercussion: options.percussion }), transpose: 0, accidentalStyle: "sharps" });
    const [system] = layoutSystems({ cells, availableWidth: 1000, maxMeasures: 4, gutter: plan.gutter });
    return { plan, system: system!, lanes: layoutLanes({ system: system!, plan, showLyrics: options.lyrics ?? true }) };
  };

  test("single-note lanes draw melodic contour: higher pitch, higher letter", () => {
    const { plan, lanes } = geometry(melody);
    expect(plan.voices[0]).toEqual({ kind: "contour", low: 55, high: 72 });
    const lane = lanes.lanes[0]!;
    const ys = [55, 60, 64, 72].map((midi) => contourBaseline(lane, midi));
    for (let index = 1; index < ys.length; index++) expect(ys[index]!).toBeLessThan(ys[index - 1]!);
    // The whole contour stays above the beam line.
    expect(Math.max(...ys)).toBeLessThan(lane.beamY);
    expect(octaveBoundaries(55, 72)).toEqual([60, 72]);
    expect(plan.gutter).toBeGreaterThan(0);
  });

  test("chord lanes keep stacked letters; drums get a grid with cymbals above kick", () => {
    const chords = [measure(1, [[note("a", 0, 1, { notes: [{ kind: "pitch", midi: 60, tie: false }, { kind: "pitch", midi: 64, tie: false }] })]])];
    expect(computeTrackPlan({ measures: chords, isPercussion: false }, 0).voices[0]).toEqual({ kind: "chord" });
    const drums = [measure(1, [[note("k", 0, 4, { notes: [{ kind: "percussion", midi: 36, label: "Bass drum", tie: false },
      { kind: "percussion", midi: 42, label: "Closed hi-hat", tie: false }] }), note("s", 1 / 4, 4, { notes: [{ kind: "percussion", midi: 38, label: "Acoustic snare", tie: false }] })]])];
    const { plan, lanes } = geometry(drums, { percussion: true });
    expect(plan.drumRows.map((row) => row.code)).toEqual(["HH", "SN", "BD"]);
    const rows = lanes.lanes[0]!.drumRows;
    expect(rows[0]!.y).toBeLessThan(rows[2]!.y);
    expect(lanes.lanes[0]!.kind).toBe("drums");
  });

  test("lyrics only reserve a row when the system has lyrics; lanes are compact", () => {
    const withLyrics = [measure(1, [[pitched("a", 0, 4, 60, { lyric: { kind: "syllable", text: "la", hyphen: false } })]])];
    const sung = geometry(withLyrics).lanes;
    const plain = geometry(withLyrics, { lyrics: false }).lanes;
    expect(sung.lanes[0]!.lyricY).not.toBeNull();
    expect(plain.lanes[0]!.lyricY).toBeNull();
    expect(plain.height).toBeLessThan(sung.height);
    expect(plain.height).toBeLessThan(160);
  });
});

describe("lyrics", () => {
  test("a held syllable gets one continuous line to its last note; hyphens sit between syllables", () => {
    const source = measure(1, [[
      pitched("a", 0, 8, 61, { lyric: { kind: "syllable", text: "al", hyphen: true } }),
      pitched("b", 1 / 8, 8, 59, { lyric: { kind: "syllable", text: "ways", hyphen: false } }),
      pitched("c", 2 / 8, 8, 59, { lyric: { kind: "hold" }, notes: [{ kind: "pitch", midi: 59, tie: true }] }),
      pitched("d", 3 / 8, 8, 54, { lyric: { kind: "hold" } }),
      pitched("e", 4 / 8, 2, 54, { lyric: { kind: "syllable", text: "love", hyphen: false } }),
    ]]);
    const cells = buildCells({ track: track([source]), transpose: 0, accidentalStyle: "sharps" });
    const [system] = layoutSystems({ cells, availableWidth: 1000, maxMeasures: 4 });
    const lyrics = layoutLyrics(system!, 0);
    expect(lyrics.syllables.map((syllable) => syllable.text)).toEqual(["al", "ways", "love"]);
    expect(lyrics.extenders).toHaveLength(1);
    const beats = (system!.cells[0]!.cell as Extract<ScoreCell, { kind: "bar" }>).layout.voices[0]!.beats;
    const ways = lyrics.syllables[1]!;
    expect(lyrics.extenders[0]!.x1).toBeGreaterThan(ways.x + ways.width / 2);
    expect(lyrics.extenders[0]!.x2).toBeCloseTo(system!.cells[0]!.x + beats[3]!.x + 6.2, 5);
    expect(lyrics.hyphens).toHaveLength(1);
    const al = lyrics.syllables[0]!;
    const hyphen = lyrics.hyphens[0]!.x;
    close(hyphen - (al.x + al.width / 2), (ways.x - ways.width / 2) - hyphen);
  });

  test("a melisma continuing from the previous line starts at the line's left edge", () => {
    const source = measure(2, [[pitched("h", 0, 4, 60, { lyric: { kind: "hold" } }), pitched("n", 1 / 4, 4, 62, { lyric: { kind: "syllable", text: "you", hyphen: false } })]]);
    const cells = buildCells({ track: track([source]), transpose: 0, accidentalStyle: "sharps" });
    const [system] = layoutSystems({ cells, availableWidth: 1000, maxMeasures: 4, gutter: 24 });
    const lyrics = layoutLyrics(system!, 0);
    expect(lyrics.extenders[0]!.x1).toBeLessThanOrEqual(24);
  });
});

describe("accessible descriptions", () => {
  test("spells accidentals, groups equal durations, marks held notes and reads lyrics", () => {
    const origin = measure(9, [[pitched("x", 3 / 4, 4, 59)]]);
    const bar = measure(10, [[
      pitched("a", 0, 8, 61, { lyric: { kind: "syllable", text: "al", hyphen: true } }),
      pitched("b", 1 / 8, 8, 59, { lyric: { kind: "syllable", text: "ways", hyphen: false } }),
      pitched("c", 2 / 8, 8, 59, { notes: [{ kind: "pitch", midi: 59, tie: true }], lyric: { kind: "hold" } }),
      pitched("d", 3 / 8, 8, 54, { lyric: { kind: "syllable", text: "love", hyphen: false } }),
      pitched("e", 4 / 8, 4, 59, { dots: 1, duration: 3 / 8, lyric: { kind: "syllable", text: "you,", hyphen: false } }),
      rest("r", 7 / 8, 1 / 8, 8),
    ]]);
    const ties = tieInfo({ measures: [origin, bar] });
    expect(describeMeasure(bar, { previous: origin, transpose: 0, accidentalStyle: "sharps", ties })).toBe(
      "Bar 10. C sharp 4, B 3, B 3 held, F sharp 3, eighth notes; B 3, dotted quarter; rest, half a beat. Lyrics: always love you.");
    expect(describeMeasure(bar, { previous: origin, transpose: 1, accidentalStyle: "flats", ties, showLyrics: false }))
      .toContain("D 4, C 4, C 4 held, G 3");
    expect(spokenPitch(70, "flats")).toBe("B flat 4");
  });

  test("announces meter, sections and triplets; whole rests and multi-rests read as instructions", () => {
    const triplets = measure(1, [[
      rest("r", 0, 2 / 4, 2),
      pitched("a", 2 / 4, 4, 62, { duration: 1 / 6, tuplet: 3, tupletStart: true }),
      pitched("b", 2 / 4 + 1 / 6, 4, 61, { duration: 1 / 6, tuplet: 3 }),
      pitched("c", 2 / 4 + 2 / 6, 4, 62, { duration: 1 / 6, tuplet: 3, tupletStop: true }),
    ]], { marker: "Verse", tripletFeel: "8th" });
    expect(describeMeasure(triplets, { transpose: 0, accidentalStyle: "sharps" })).toBe(
      "Bar 1. Verse. 4/4 time. Swing eighths. Rest, 2 beats; triplet: D 4, C sharp 4, D 4, quarter notes.");
    expect(describeMeasure(measure(3, [[rest("w", 0, 1, 1)]]), { previous: triplets, transpose: 0, accidentalStyle: "sharps" }))
      .toBe("Bar 3. Rest, 4 beats.");
    expect(describeMultiRest([measure(1, [[]]), measure(2, [[]]), measure(3, [[]])])).toBe("Bars 1 to 3: Rest, 3 bars of 4/4.");
    expect(formatBeats(1.5)).toBe("1 and a half beats");
  });

  test("drum bars say which instrument plays on which count", () => {
    const groove = measure(42, [[
      note("a", 0, 8, { notes: [{ kind: "percussion", midi: 36, label: "Bass drum", tie: false }] }),
      note("b", 1 / 4, 8, { notes: [{ kind: "percussion", midi: 38, label: "Acoustic snare", tie: false }] }),
      note("c", 3 / 4, 8, { notes: [{ kind: "percussion", midi: 38, label: "Acoustic snare", tie: false }] }),
      note("d", 7 / 8, 8, { notes: [{ kind: "percussion", midi: 36, label: "Bass drum", tie: false }] }),
    ]]);
    const plan = computeTrackPlan({ measures: [groove], isPercussion: true }, 0);
    expect(describeMeasure(groove, { previous: groove, transpose: 0, accidentalStyle: "sharps", percussion: true, drumRows: plan.drumRows }))
      .toBe("Bar 42. Snare on 2 and 4. Bass drum on 1 and the and of 4.");
    expect(positionName(0.25, groove)).toBe("the e of 1");
  });

  test("tie info marks continuation beats that need no new attack", () => {
    const a = pitched("a", 0, 2, 60);
    const b = pitched("b", 2 / 4, 4, 60, { notes: [{ kind: "pitch", midi: 60, tie: true }] });
    const info = tieInfo({ measures: [measure(1, [[a, b]])] });
    expect(info.continuation.has("b")).toBe(true);
    expect(info.tiesForward.has("a")).toBe(true);
    expect(cellWidth({ kind: "multirest", key: "r1", first: 1, last: 2, measures: [], width: 210, contentStart: 0, contentEnd: 0,
      showMeter: false, header: { marker: null, feel: null, tempo: null, endings: [], repeatCount: 0 } })).toBe(210);
  });
});

// ---------------------------------------------------------------------------
// Round 2 (RS3–RS20, RV3, RV21)
// ---------------------------------------------------------------------------

type FixtureTrack = { name: string; isPercussion: boolean; measures: Measure[]; tempos: { measure: number; position: number; bpm: number }[] };
const gokVocal: FixtureTrack = await Bun.file(new URL("./fixtures/layout-gok-vocal.json", import.meta.url)).json();
const imlPianoRh: FixtureTrack = await Bun.file(new URL("./fixtures/layout-iml-piano-rh.json", import.meta.url)).json();

function pageLayout(source: FixtureTrack, availableWidth: number, density: "regular" | "compact", options: { print?: boolean } = {}) {
  const plan = computeTrackPlan(source, 0);
  const cells = buildCells({ track: source, transpose: 0, accidentalStyle: "sharps", density });
  return layoutSystems({
    cells, availableWidth, maxMeasures: options.print ? 3 : 4, gutter: plan.gutter, density,
    ...(options.print ? { minFitScale: MIN_FIT_SCALE_PRINT } : {}),
  });
}

function beatRatios(systems: SystemLayout[]) {
  return systems.flatMap((system) => system.cells).flatMap(({ cell }) => {
    if (cell.kind !== "bar" || cell.layout.fullRest) return [];
    const length = beatLength(cell.layout.measure);
    const widths = cell.layout.slots.filter((slot) => slot.duration >= length - 0.0001).map((slot) => slot.width);
    return widths.length < 2 ? [] : [Math.max(...widths) / Math.min(...widths)];
  });
}

describe("page density and even beats (real parts)", () => {
  test("phone (390 px): the God Only Knows vocal has no bar with a beat more than 1.5× another", () => {
    const ratios = beatRatios(pageLayout(gokVocal, 366, "compact"));
    expect(ratios.length).toBeGreaterThan(60);
    expect(Math.max(...ratios)).toBeLessThanOrEqual(1.5);
  });

  test("In My Life piano RH (32nds) never has a beat more than 2× another, at any width", () => {
    for (const [width, density] of [[366, "compact"], [656, "compact"], [1019, "regular"]] as const) {
      expect(Math.max(...beatRatios(pageLayout(imlPianoRh, width, density)))).toBeLessThanOrEqual(2);
    }
  });

  test("tablet portrait (768) and landscape phone (844×390) set two bars per line", () => {
    for (const width of [656, 788]) {
      const systems = pageLayout(gokVocal, width, "compact");
      const twoUp = systems.filter((system) => system.cells.length >= 2).length / systems.length;
      expect(twoUp).toBeGreaterThanOrEqual(0.8);
      expect(systems.every((system) => system.fitScale >= 0.84 - 0.001 || system.cells.length === 1)).toBe(true);
    }
  });

  test("print keeps bars together at ≥ 0.8 scale (about half the systems of one bar per line)", () => {
    const systems = pageLayout(gokVocal, 720, "regular", { print: true });
    expect(systems.length).toBeLessThanOrEqual(42);
    expect(systems.every((system) => system.fitScale >= MIN_FIT_SCALE_PRINT - 0.001 || system.cells.length === 1)).toBe(true);
  });

  test("wide screens (1920) reach three bars on some lines", () => {
    const systems = pageLayout(gokVocal, 1248, "regular");
    expect(systems.some((system) => system.cells.length >= 3)).toBe(true);
    for (const system of systems) expect(system.width * system.fitScale).toBeLessThanOrEqual(1248 + 0.5);
  });

  test("justified lines even out beats across the whole row", () => {
    const crowded = layout(measure(1, [[note("a", 0), ...Array.from({ length: 4 }, (_, index) => pitched(`s${index}`, 1 / 4 + index / 16, 16, 61)),
      note("c", 2 / 4), note("d", 3 / 4)]]));
    const plain = layout(measure(2, [[note("x", 0), note("y", 1 / 4), note("z", 2 / 4), note("w", 3 / 4)]]));
    const cells: ScoreCell[] = [crowded, plain].map((source) => ({ kind: "bar", key: `m${source.measure.number}`, first: source.measure.number,
      last: source.measure.number, layout: source, header: { marker: null, feel: null, tempo: null, endings: [], repeatCount: 0 } }));
    const natural = cellWidth(cells[0]!) + cellWidth(cells[1]!);
    const filled = fillRow(cells, natural + 1200);
    close(filled[0]!.width + filled[1]!.width, natural + 1200);
    const slots = filled.flatMap(({ cell }) => (cell.kind === "bar" ? cell.layout.slots.map((slot) => slot.width) : []));
    for (const width of slots) close(width, slots[0]!);
  });
});

describe("rests inside split bars (RS14)", () => {
  test("a segment holding only a rest joins its neighbour", () => {
    const source = measure(9, [[rest("r", 0, 2 / 4, 2), ...Array.from({ length: 8 }, (_, index) => pitched(`n${index}`, 2 / 4 + index / 16, 16, 61))]]);
    const parts = splitMeasure(layout(source), 200, "regular");
    for (const part of parts) {
      expect(part.voices[0]!.beats.some((placed) => placed.beat.kind === "notes")).toBe(true);
    }
  });
});

describe("contour by letter name (RS4) and octave guides (RS3)", () => {
  test("diatonic steps: C and C♯ share a step; flats sit with their letter; E→F is one step like D→E", () => {
    expect(diatonicStep(60)).toBe(diatonicStep(61));
    expect(diatonicStep(61, "flats")).toBe(diatonicStep(62));
    expect(diatonicStep(65) - diatonicStep(64)).toBe(1);
    expect(diatonicStep(64) - diatonicStep(62)).toBe(1);
    expect(diatonicStep(72) - diatonicStep(60)).toBe(7);
  });

  test("contour spacing: up to 7 px per letter step, at least 4.5, smaller on compact", () => {
    expect(contourStep(11)).toBe(7);
    expect(contourStep(30)).toBe(4.5);
    expect(contourStep(11, "compact")).toBeCloseTo(60 / 11, 5);
    expect(contourStep(0)).toBe(0);
  });

  const melody = (accidentals: "sharps" | "flats" = "sharps") => {
    const source = [measure(1, [[pitched("a", 0, 4, 59), pitched("b", 1 / 4, 4, 60), pitched("c", 2 / 4, 4, 61), pitched("d", 3 / 4, 4, 64)]]),
      measure(2, [[pitched("e", 0, 2, 72), pitched("f", 2 / 4, 2, 55)]])];
    const plan = computeTrackPlan({ measures: source, isPercussion: false }, 0);
    const cells = buildCells({ track: track(source), transpose: 0, accidentalStyle: accidentals });
    const [system] = layoutSystems({ cells, availableWidth: 1000, maxMeasures: 4, gutter: plan.gutter });
    const geometry = layoutLanes({ system: system!, plan, showLyrics: false, accidentalStyle: accidentals });
    return { system: system!, lane: geometry.lanes[0]! };
  };

  test("C4 and C♯4 sit at the same height, a letter step apart from B3", () => {
    const { lane } = melody();
    expect(contourBaseline(lane, 60)).toBeCloseTo(contourBaseline(lane, 61), 5);
    expect(contourBaseline(lane, 59) - contourBaseline(lane, 60)).toBeCloseTo(lane.contour!.step, 5);
    const flats = melody("flats").lane;
    expect(contourBaseline(flats, 61)).toBeCloseTo(contourBaseline(flats, 62), 5);
  });

  test("octave guides sit between B and C and break around every letter they would cross", () => {
    const { system, lane } = melody();
    const guides = octaveGuides(system, lane, { transpose: 0, accidentalStyle: "sharps" });
    expect(guides.map((guide) => guide.octave)).toEqual([4, 5]);
    const c4 = guides[0]!;
    expect(c4.y).toBeLessThan(contourBaseline(lane, 59));
    expect(c4.y).toBeGreaterThan(contourBaseline(lane, 60) - 19 * 0.72);
    // Every letter whose box the line crosses lies in a gap.
    for (const { cell, x: cellX } of system.cells) {
      if (cell.kind !== "bar") continue;
      for (const placed of cell.layout.voices[0]!.beats) {
        const baseline = contourBaseline(lane, placed.notes[0]!.midi);
        if (c4.y < baseline - 19 * 0.88 - 2 || c4.y > baseline + 4) continue;
        const left = cellX + placed.x - placed.labelWidth / 2;
        const right = cellX + placed.x + placed.labelWidth / 2;
        expect(c4.segments.some(([from, to]) => from < right && to > left)).toBe(false);
      }
    }
    expect(c4.segments.length).toBeGreaterThan(1);
  });

  test("tuplet brackets get their own row above the letters (RS19)", () => {
    const source = [measure(1, [[pitched("t1", 0, 4, 72, { duration: 1 / 6, tuplet: 3 }), pitched("t2", 1 / 6, 4, 60, { duration: 1 / 6, tuplet: 3 }),
      pitched("t3", 2 / 6, 4, 61, { duration: 1 / 6, tuplet: 3 })]])];
    const plan = computeTrackPlan({ measures: source, isPercussion: false }, 0);
    const [system] = layoutSystems({ cells: buildCells({ track: track(source), transpose: 0, accidentalStyle: "sharps" }), availableWidth: 800, maxMeasures: 4 });
    const lane = layoutLanes({ system: system!, plan, showLyrics: false }).lanes[0]!;
    const sharpTop = contourBaseline(lane, 72) - 19 * 0.88;
    expect(sharpTop - (lane.tupletY! + 4)).toBeGreaterThanOrEqual(5);
  });

  test("lyrics keep a clear line below the beat numbers, also on compact (RS19)", () => {
    const sung = [measure(1, [[pitched("a", 0, 4, 60, { lyric: { kind: "syllable", text: "All", hyphen: false } })]])];
    const plan = computeTrackPlan({ measures: sung, isPercussion: false }, 0);
    for (const density of ["regular", "compact"] as const) {
      const [system] = layoutSystems({ cells: buildCells({ track: track(sung), transpose: 0, accidentalStyle: "sharps", density }), availableWidth: 800, maxMeasures: 4, density });
      const lane = layoutLanes({ system: system!, plan, showLyrics: true, density }).lanes[0]!;
      expect(lane.lyricY! - 15 * 0.75 - lane.numbersY).toBeGreaterThanOrEqual(10);
    }
  });

  test("small-text scale grows the header and beat-number rows", () => {
    expect(headerMetrics(true, 1).height).toBe(42);
    expect(headerMetrics(false, 1).height).toBe(20);
    expect(headerMetrics(true, 1.4).height).toBeGreaterThan(42);
    const { system } = melody();
    const plan = computeTrackPlan({ measures: [], isPercussion: false }, 0);
    const normal = layoutLanes({ system, plan, showLyrics: false }).lanes[0]!;
    const large = layoutLanes({ system, plan, showLyrics: false, textScale: 1.4 }).lanes[0]!;
    expect(large.numbersY - large.headY).toBeGreaterThan(normal.numbersY - normal.headY);
  });
});

describe("chord lanes (RS18)", () => {
  const chord = (id: string, start: number, midis: number[], tie = false) =>
    note(id, start, 4, { notes: midis.map((midi) => ({ kind: "pitch" as const, midi, tie })) });

  test("identical consecutive chords become simile marks; changes, ties and new bars spell letters", () => {
    const beats = [chord("a", 0, [60, 64, 67]), chord("b", 1 / 4, [67, 60, 64]), rest("r", 2 / 4, 1 / 8, 8),
      chord("c", 5 / 8, [60, 64, 67]), chord("d", 3 / 4, [60, 64, 67], true)];
    expect([...chordRepeatIds(beats)]).toEqual(["b", "c"]);
    expect([...chordRepeatIds([pitched("x", 0, 4, 60), pitched("y", 1 / 4, 4, 60)])]).toEqual([]);
    const placed = layout(measure(1, [beats])).voices[0]!.beats;
    expect(placed.filter((item) => item.repeat).map((item) => item.beat.id)).toEqual(["b", "c"]);
    // Repeats take less room than spelled stacks.
    const spelled = layout(measure(1, [[chord("a", 0, [60, 64, 67]), chord("b2", 1 / 4, [62, 65, 69]), chord("c2", 2 / 4, [60, 64, 67]), chord("d2", 3 / 4, [62, 65, 69])]]));
    const repeated = layout(measure(1, [Array.from({ length: 4 }, (_, index) => chord(`r${index}`, index / 4, [60, 64, 67]))]));
    expect(repeated.width).toBeLessThanOrEqual(spelled.width);
  });

  test("a repeated chord that starts a split segment is spelled again", () => {
    const beats = Array.from({ length: 16 }, (_, index) => note(`c${index}`, index / 16, 16, {
      notes: [{ kind: "pitch", midi: 60, tie: false }, { kind: "pitch", midi: 64, tie: false }, { kind: "pitch", midi: 67, tie: false }],
    }));
    const parts = splitMeasure(layout(measure(1, [beats])), 160);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.voices[0]!.beats[0]!.repeat).toBe(false);
  });

  test("register markers when the lowest note jumps an octave or more", () => {
    const source = [measure(1, [[chord("a", 0, [48, 52]), chord("b", 1 / 4, [60, 64]), chord("c", 2 / 4, [62, 65]), chord("d", 3 / 4, [47, 50])]])];
    const plan = computeTrackPlan({ measures: source, isPercussion: false }, 0);
    expect([...registerJumps({ measures: source }, plan)]).toEqual([["b", "up"], ["d", "down"]]);
  });
});

describe("cursor and captions (RS8, RS11, RS20)", () => {
  test("held notes point back to the note that was attacked, across bars", () => {
    const source = [
      measure(1, [[pitched("a", 0, 1, 60)]]),
      measure(2, [[pitched("b", 0, 2, 60, { notes: [{ kind: "pitch", midi: 60, tie: true }] }),
        pitched("c", 2 / 4, 2, 60, { notes: [{ kind: "pitch", midi: 60, tie: true }] })]]),
    ];
    const info = tieInfo({ measures: source });
    expect(info.origin.get("b")).toBe("a");
    expect(info.origin.get("c")).toBe("a");
    expect(info.origin.has("a")).toBe(false);
  });

  test("multi-rest captions count the bars still to come, then the beats into the entry", () => {
    expect(multiRestCaption(1, 8, 1, "E4 on 3")[0]).toBe("Bar 1 of 8 · 7 more after this");
    expect(multiRestCaption(7, 8, 2, null)[0]).toBe("Bar 7 of 8 · 1 more after this");
    expect(multiRestCaption(8, 8, 3, "E4 on 3")[0]).toBe("Get ready · 3 · next E4 on 3");
    expect(multiRestCaption(8, 8, 4, null)[0]).toBe("Get ready · 4");
    const short = multiRestCaption(2, 8, 1, null);
    expect(short[short.length - 1]!.length).toBeLessThan(6);
  });

  test("bar sentences announce printed tempo changes", () => {
    const source = measure(5, [[pitched("a", 0, 1, 60)]]);
    expect(describeMeasure(source, { transpose: 0, accidentalStyle: "sharps", tempo: 119.6 })).toBe("Bar 5. Tempo 120. 4/4 time. C 4, whole.");
  });
});
