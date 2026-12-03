import { describe, expect, test } from "bun:test";
import type { Measure, ScoreTrack } from "../shared/model";
import { usedSymbols } from "../shared/track-info";
import { beatsInWords, keyFacts } from "./NotationHelp";

let beatId = 0;
function note(denominator: number, midi = 60, start = 0) {
  return {
    id: `b${beatId++}`, start, duration: 4 / denominator, denominator, dots: 0, tuplet: null, tupletStart: false, tupletStop: false,
    grace: false, beamStart: false, beamStop: false, kind: "notes" as const, notes: [{ kind: "pitch" as const, midi, tie: false }], lyric: null,
  };
}
function measure(index: number, beats: Measure["voices"][number]["beats"], extra: Partial<Measure> = {}): Measure {
  return {
    index, number: index + 1, timeSignature: { beats: 4, unit: 4 }, marker: null, repeatStart: false, repeatCount: 0,
    alternateEndings: [], tripletFeel: null, voices: [{ beats }], ...extra,
  };
}
function track(measures: Measure[], extra: Partial<ScoreTrack> = {}): ScoreTrack {
  return {
    id: 0, name: "Test | Lead", instrument: "Voice", isVocal: true, isPercussion: false, tuning: [], measures,
    tempos: [{ measure: 0, position: 0, bpm: 100 }], noteCount: 1, range: null, ...extra,
  };
}

describe("beatsInWords", () => {
  const simple = { beats: 4, unit: 4, compound: false };
  const compound = { beats: 6, unit: 8, compound: true };
  test("simple meters count quarter-note beats", () => {
    expect(beatsInWords(1, simple)).toBe("One beat");
    expect(beatsInWords(2, simple)).toBe("Two beats");
    expect(beatsInWords(0.5, simple)).toBe("Half a beat");
    expect(beatsInWords(0.125, simple)).toBe("An eighth of a beat");
  });
  test("compound meters count dotted-quarter beats", () => {
    expect(beatsInWords(0.5, compound)).toBe("A third of a beat");
    expect(beatsInWords(1, compound)).toBe("Two thirds of a beat");
    expect(beatsInWords(1.5, compound)).toBe("One beat");
  });
  test("cut time counts half-note beats", () => {
    expect(beatsInWords(1, { beats: 2, unit: 2, compound: false })).toBe("Half a beat");
  });
});

describe("usedSymbols / keyFacts (RS12)", () => {
  test("32nds are not counted as sixteenths", () => {
    const used = usedSymbols(track([measure(0, [note(32), note(16, 62, 0.125)])]));
    expect(used.thirtySeconds).toBe(true);
    expect(used.sixteenths).toBe(true);
  });

  test("swing, repeats, endings and meters come from the data", () => {
    const used = usedSymbols(track([
      measure(0, [note(4)], { tripletFeel: "8th", repeatStart: true, timeSignature: { beats: 3, unit: 4 } }),
      measure(1, [note(4)], { repeatCount: 2, alternateEndings: [1], timeSignature: { beats: 3, unit: 4 } }),
      measure(2, [note(4)], { tripletFeel: "off" }),
    ]));
    expect(used.swing).toBe(true);
    expect(used.swingFeels).toEqual(["8th", "off"]);
    expect(used.repeats).toBe(true);
    expect(used.endings).toBe(true);
    expect(used.meters).toEqual(["3/4", "4/4"]);
  });

  test("a lone empty bar is a bar rest; two in a row are a multi-bar rest", () => {
    const lone = usedSymbols(track([measure(0, [note(4)]), measure(1, []), measure(2, [note(4)])]));
    expect(lone.barRests).toBe(true);
    expect(lone.multiRests).toBe(false);
    const run = usedSymbols(track([measure(0, [note(4)]), measure(1, []), measure(2, []), measure(3, [note(4)])]));
    expect(run.barRests).toBe(false);
    expect(run.multiRests).toBe(true);
  });

  test("facts: meter, tempo change, octave guide and drum rows", () => {
    const pitched = keyFacts(track(
      [measure(0, [note(4, 59), note(4, 64, 1)], { timeSignature: { beats: 6, unit: 8 } })],
      { tempos: [{ measure: 0, position: 0, bpm: 100 }, { measure: 0, position: 2, bpm: 119 }] },
    ));
    expect(pitched.meter).toEqual({ beats: 6, unit: 8, compound: true });
    expect(pitched.tempoChange).toBe(119);
    expect(pitched.octaveGuide).toBe(60);
    expect(pitched.drumRows).toEqual([]);

    const drums = keyFacts(track([measure(0, [
      { ...note(4, 38), notes: [{ kind: "percussion", midi: 38, label: "Snare", tie: false }] },
      { ...note(4, 36, 1), notes: [{ kind: "percussion", midi: 36, label: "Kick", tie: false }] },
    ])], { isPercussion: true }));
    expect(drums.drumRows.map((row) => row.code)).toEqual(["SN", "BD"]);
    expect(drums.octaveGuide).toBeNull();
  });
});
