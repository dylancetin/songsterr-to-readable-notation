import type { Beat, Lyric, ScoreTrack } from "../../shared/model";

type NoteSpec = [start: number, duration: number, denominator: number, midi: number | null, lyric?: string, extra?: Partial<Beat>];

function beat(id: string, [start, duration, denominator, midi, lyric, extra]: NoteSpec): Beat {
  const timing = {
    id, start, duration, denominator, dots: 0, tuplet: null, tupletStart: false, tupletStop: false,
    grace: false, beamStart: false, beamStop: false,
  };
  if (midi === null) return { ...timing, kind: "rest", ...extra } as Beat;
  const tie = lyric === "_";
  const parsed: Lyric | null = !lyric ? null : lyric === "_" ? { kind: "hold" }
    : { kind: "syllable", text: lyric.replace(/-$/, ""), hyphen: lyric.endsWith("-") };
  return { ...timing, kind: "notes", notes: [{ kind: "pitch", midi, tie }], lyric: parsed, ...extra } as Beat;
}

/**
 * Two bars of "God Only Knows" (lead vocal, bars 9–10): a triplet pickup, held
 * syllables and a dotted quarter — enough to show every core idea of the page.
 * Use with <Score track={sampleTrack} variant="sample" … />.
 */
export const sampleTrack: ScoreTrack = {
  id: 0, name: "Lead vocal", instrument: "Voice", isVocal: true, isPercussion: false, tuning: [],
  noteCount: 9, range: { low: 54, high: 62 },
  tempos: [{ measure: 0, position: 0, bpm: 114 }],
  measures: [
    {
      index: 0, number: 9, timeSignature: { beats: 4, unit: 4 }, marker: null, repeatStart: false, repeatCount: 0,
      alternateEndings: [], tripletFeel: null,
      voices: [{ beats: [
        beat("s:0", [0, 2, 2, null]),
        beat("s:1", [2, 2 / 3, 4, 62, "I", { tuplet: 3, tupletStart: true }]),
        beat("s:2", [2 + 2 / 3, 2 / 3, 4, 61, "may", { tuplet: 3 }]),
        beat("s:3", [2 + 4 / 3, 2 / 3, 4, 62, "not", { tuplet: 3, tupletStop: true }]),
      ] }],
    },
    {
      index: 1, number: 10, timeSignature: { beats: 4, unit: 4 }, marker: null, repeatStart: false, repeatCount: 0,
      alternateEndings: [], tripletFeel: null,
      voices: [{ beats: [
        beat("s:4", [0, 0.5, 8, 61, "al-", { beamStart: true }]),
        beat("s:5", [0.5, 0.5, 8, 59, "ways"]),
        beat("s:6", [1, 0.5, 8, 59, "_"]),
        beat("s:7", [1.5, 0.5, 8, 54, "love", { beamStop: true }]),
        beat("s:8", [2, 0.5, 8, 54, "_"]),
        beat("s:9", [2.5, 1.5, 4, 59, "you", { dots: 1 }]),
      ] }],
    },
  ],
};
