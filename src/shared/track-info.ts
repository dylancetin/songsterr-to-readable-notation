import type { ScoreTrack } from "./model";

/** The first measure containing at least one sounding note, if any. */
export function firstNoteMeasure(track: ScoreTrack) {
  return track.measures.find((measure) =>
    measure.voices.some((voice) => voice.beats.some((beat) => beat.kind === "notes")),
  );
}

/** Whether any note in the track carries a lyric syllable. */
export function trackHasLyrics(track: ScoreTrack) {
  return track.measures.some((measure) => measure.voices.some((voice) =>
    voice.beats.some((beat) => beat.kind === "notes" && beat.lyric?.kind === "syllable")));
}

/**
 * Songsterr names parts "Performer | Part". Split on the first " | " so the UI
 * can lead with the part (what the reader chooses by) and show the performer
 * as secondary text. No separator → the whole name is the part.
 */
export function splitTrackName(name: string): { part: string; performer: string | null } {
  // Songsterr names are "Performer | Part" or "Performer | Gear | Part": the part is
  // the last segment; everything before it (performer, gear) becomes the byline.
  const segments = name.split(" | ").map((segment) => segment.trim()).filter(Boolean);
  if (segments.length < 2) return { part: segments[0] ?? (name.trim() || name), performer: null };
  const part = segments.at(-1)!;
  return { part, performer: segments.slice(0, -1).join(" · ") };
}

export type TrackGroup = "voices" | "guitars" | "bass" | "keys" | "strings" | "winds" | "drums" | "other";

export const TRACK_GROUP_LABELS: Record<TrackGroup, string> = {
  voices: "Voices",
  guitars: "Guitars",
  bass: "Bass",
  keys: "Keys",
  strings: "Strings",
  winds: "Winds & brass",
  drums: "Drums & percussion",
  other: "Other",
};

export const TRACK_GROUP_ORDER: TrackGroup[] = ["voices", "guitars", "bass", "keys", "strings", "winds", "drums", "other"];

type GroupableTrack = { name: string; instrument: string; isVocal: boolean; isPercussion: boolean };

const GROUP_PATTERNS: [TrackGroup, RegExp][] = [
  ["voices", /\b(voice|vocals?|choir|singer|soprano|tenor voice|backing vox|vox)\b/],
  ["drums", /\b(drums?|drum ?kit|percussion|timpani|cymbals?|congas?|bongos?|tambourine|shaker|cowbell|marimba|xylophone|vibraphone|glockenspiel|claps?)\b/],
  ["winds", /\b(flutes?|piccolo|clarinets?|oboes?|bassoons?|sax(ophone)?s?|horns?|trumpets?|trombones?|tubas?|brass|woodwinds?|recorder|whistle|cornets?|flugelhorn|harmonica)\b/],
  ["bass", /\b(bass|basses|bass guitar|contrabass|double bass|upright bass)\b/],
  ["guitars", /\b(guitars?|banjo|mandolin|ukulele|sitar|lute|dobro|12-string)\b/],
  ["keys", /\b(piano|keys|keyboards?|organ|harpsichord|synth\w*|clav\w*|celesta|rhodes|wurlitzer|accordion|pad|electric piano)\b/],
  ["strings", /\b(violins?|violas?|cellos?|strings?|harp|orchestra\w*|fiddle)\b/],
];

function classify(text: string): TrackGroup | null {
  const lower = text.toLowerCase();
  for (const [group, pattern] of GROUP_PATTERNS) if (pattern.test(lower)) return group;
  return null;
}

/**
 * Instrument family for grouping the parts list (F17). The part's own name
 * ("Alto Flute") wins over the General MIDI instrument Songsterr assigns, which
 * is often a placeholder.
 */
export function trackGroup(track: GroupableTrack): TrackGroup {
  if (track.isVocal) return "voices";
  if (track.isPercussion) return "drums";
  return classify(splitTrackName(track.name).part) ?? classify(track.instrument) ?? "other";
}

/** Which notation ideas a track actually uses — drives the reading key (S18). */
export type UsedSymbols = {
  percussion: boolean;
  chords: boolean;
  whole: boolean;
  half: boolean;
  quarter: boolean;
  eighths: boolean;
  sixteenths: boolean;
  /** 32nd notes or shorter (three beams). */
  thirtySeconds: boolean;
  dotted: boolean;
  ties: boolean;
  triplets: boolean;
  grace: boolean;
  rests: boolean;
  longRests: boolean;
  multiRests: boolean;
  /** A single empty bar between played bars ("Rest · 4 beats"). */
  barRests: boolean;
  lyrics: boolean;
  lyricHyphens: boolean;
  lyricHolds: boolean;
  swing: boolean;
  /** Swing feels in order of appearance ("8th", "16th"; "off" = back to straight). */
  swingFeels: string[];
  /** Repeat signs (start or end). */
  repeats: boolean;
  /** First/second-ending brackets. */
  endings: boolean;
  /** Time signatures as "beats/unit", most-used first. */
  meters: string[];
};

export function usedSymbols(track: ScoreTrack): UsedSymbols {
  const used: UsedSymbols = {
    percussion: track.isPercussion, chords: false, whole: false, half: false, quarter: false, eighths: false,
    sixteenths: false, thirtySeconds: false, dotted: false, ties: false, triplets: false, grace: false, rests: false,
    longRests: false, multiRests: false, barRests: false, lyrics: false, lyricHyphens: false, lyricHolds: false, swing: false,
    swingFeels: [], repeats: false, endings: false, meters: [],
  };
  const meterCounts = new Map<string, number>();
  let emptyRun = 0;
  for (const measure of track.measures) {
    const feel = measure.tripletFeel;
    if (feel && feel !== "off") used.swing = true;
    if (feel && !used.swingFeels.includes(feel)) used.swingFeels.push(feel);
    if (measure.repeatStart || measure.repeatCount > 0) used.repeats = true;
    if (measure.alternateEndings.length > 0) used.endings = true;
    const meter = `${measure.timeSignature.beats}/${measure.timeSignature.unit}`;
    meterCounts.set(meter, (meterCounts.get(meter) ?? 0) + 1);
    let hasNotes = false;
    for (const voice of measure.voices) {
      for (const beat of voice.beats) {
        if (beat.dots > 0) used.dotted = true;
        if (beat.tuplet !== null && beat.tuplet > 1) used.triplets = true;
        if (beat.kind === "rest") {
          used.rests = true;
          if (beat.denominator <= 2) used.longRests = true;
          continue;
        }
        hasNotes = true;
        if (beat.grace) used.grace = true;
        if (beat.notes.length > 1) used.chords = true;
        if (beat.notes.some((note) => note.tie)) used.ties = true;
        if (beat.denominator <= 1) used.whole = true;
        else if (beat.denominator === 2) used.half = true;
        else if (beat.denominator === 4) used.quarter = true;
        else if (beat.denominator === 8) used.eighths = true;
        else if (beat.denominator === 16) used.sixteenths = true;
        else used.thirtySeconds = true;
        if (beat.lyric?.kind === "syllable") {
          used.lyrics = true;
          if (beat.lyric.hyphen) used.lyricHyphens = true;
        } else if (beat.lyric?.kind === "hold") used.lyricHolds = true;
      }
    }
    if (hasNotes && emptyRun === 1) used.barRests = true;
    emptyRun = hasNotes ? 0 : emptyRun + 1;
    if (emptyRun >= 2) used.multiRests = true;
  }
  if (emptyRun === 1) used.barRests = true;
  // Most-used first; ties keep the order of appearance.
  used.meters = [...meterCounts.entries()].sort((a, b) => b[1] - a[1]).map(([meter]) => meter);
  return used;
}
