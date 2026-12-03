import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import type { ScoreTrack } from "../shared/model";
import { usedSymbols } from "../shared/track-info";
import type { UsedSymbols } from "../shared/track-info";
import { chordRepeatIds, computeTrackPlan, feelLabel, formatBeats, isCompound, octaveBoundaries, registerJumps, tempoMarks } from "./score-layout";
import { ICON } from "./icons";
import { AccidentalIcon, NotationSnippet } from "./notation";
import type { DrumHitKind, SnippetKind } from "./notation";
import {
  BarRestSnippet, BeatRulerSnippet, ChordRepeatSnippet, RegisterJumpSnippet, DrumGridSnippet, DrumHitsSnippet, EndingsSnippet, MeterSnippet, OctaveGuideSnippet,
  RepeatSnippet, SplitBarSnippet, SwingSnippet, TempoSnippet, ThirtySecondsSnippet,
} from "./NotationHelpSnippets";
import type { KeyDrumRow } from "./NotationHelpSnippets";

/** What the open part (or, without one, a typical part) puts on the page. */
export type KeyFacts = {
  /** null = no part open: show the general key. */
  used: UsedSymbols | null;
  meter: { beats: number; unit: number; compound: boolean };
  /** Other time signatures used later in the part ("3/4"). */
  otherMeters: string[];
  /** First printed tempo change (bpm), or null when the speed never changes. */
  tempoChange: number | null;
  drumRows: KeyDrumRow[];
  /** Midi of a C whose octave guide the page draws, or null. */
  octaveGuide: number | null;
  /** The page currently splits a bar across two lines (depends on width and zoom). */
  splitBar: number | null;
  /** Play count of the first repeat. */
  repeatCount: number;
  /** Chord lanes draw a repeated chord as a simile mark. */
  chordRepeats: boolean;
  /** Chord lanes mark octave jumps with ▲/▼. */
  registerJumps: boolean;
};

type Entry = {
  id: string;
  term: (facts: KeyFacts) => string;
  glyph: (facts: KeyFacts) => ReactNode;
  caption: (facts: KeyFacts) => ReactNode;
  /** Show only when the part uses it. */
  when?: (facts: KeyFacts & { used: UsedSymbols }) => boolean;
  /** Shown on the general key (no part open). Default: true unless `when` is set. */
  general?: boolean;
  /** Pitch ideas: hidden for drum parts. */
  pitched?: boolean;
};

type Group = { title: string; entries: Entry[] };

const snippet = (kind: SnippetKind) => () => <NotationSnippet kind={kind} />;
const text = (value: ReactNode) => () => value;
const term = (value: string) => () => value;

/** The beat in quarter notes: a quarter in x/4, a half in x/2, a dotted quarter in 6/8. */
function beatQuarters(meter: KeyFacts["meter"]) {
  return meter.compound ? 12 / meter.unit : 4 / meter.unit;
}

const NUMBER_WORDS = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];
const FRACTION_WORDS: [number, string][] = [
  [1 / 2, "Half a beat"], [1 / 3, "A third of a beat"], [2 / 3, "Two thirds of a beat"], [1 / 4, "A quarter of a beat"],
  [3 / 4, "Three quarters of a beat"], [1 / 6, "A sixth of a beat"], [1 / 8, "An eighth of a beat"], [1 / 12, "A twelfth of a beat"],
  [1 / 16, "A sixteenth of a beat"], [3 / 2, "One and a half beats"], [4 / 3, "One and a third beats"], [8 / 3, "Two and two thirds beats"],
];

/** "One beat", "Half a beat", "Two thirds of a beat" — a note value measured in the part's beat. */
export function beatsInWords(quarters: number, meter: KeyFacts["meter"]): string {
  const beats = quarters / beatQuarters(meter);
  const whole = Math.round(beats);
  if (Math.abs(beats - whole) < 1e-6 && whole >= 1 && whole < NUMBER_WORDS.length) return `${NUMBER_WORDS[whole]} ${whole === 1 ? "beat" : "beats"}`;
  const fraction = FRACTION_WORDS.find(([value]) => Math.abs(value - beats) < 1e-6);
  if (fraction) return fraction[1];
  const words = formatBeats(beats);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Note-value caption: "Two beats (half note)." / "A third of a beat each (eighth notes)." */
function valueCaption(quarters: number, name: string, facts: KeyFacts, each = false, extra = "") {
  const words = beatsInWords(quarters, facts.meter);
  return `${words}${each ? " each" : ""} (${name}).${extra ? ` ${extra}` : ""}`;
}

const GROUPS: Group[] = [
  {
    title: "Pitch",
    entries: [
      { id: "letter", term: term("Letter"), glyph: snippet("note-name"), pitched: true,
        caption: text(<>The note to play. <AccidentalIcon kind="sharp" title="Sharp" /> is a half step up, <AccidentalIcon kind="flat" title="Flat" /> a half step down.</>) },
      { id: "octave", term: term("Small number"), glyph: snippet("octave-ruler"), pitched: true,
        caption: text(<>The octave. <b>C4</b> is middle C; each octave starts at C.</>) },
      { id: "contour", term: term("Height"), glyph: snippet("contour"), pitched: true,
        caption: text("Higher notes sit higher, so you can see the tune's shape."), when: ({ used }) => !used.chords },
      { id: "guide", term: (facts) => `Dotted line, “C${(facts.octaveGuide ?? 60) / 12 - 1} ▲”`, pitched: true,
        glyph: (facts) => <OctaveGuideSnippet c={facts.octaveGuide ?? 60} />,
        caption: (facts) => {
          const octave = (facts.octaveGuide ?? 60) / 12 - 1;
          return <>An octave line. Notes above it are <b>C{octave}</b> or higher; notes below are octave {octave - 1}.</>;
        },
        when: (facts) => facts.octaveGuide !== null },
      { id: "chord", term: term("Stack"), glyph: snippet("chord"), pitched: true,
        caption: text("Letters stacked together are played at the same time."), when: ({ used }) => used.chords, general: false },
      { id: "chord-repeat", term: term("Slash with two dots"), glyph: () => <ChordRepeatSnippet />, pitched: true,
        caption: text("The same chord again: play the stack before it once more."), when: (facts) => facts.chordRepeats, general: false },
      { id: "register", term: term("Small ▲ or ▼"), glyph: () => <RegisterJumpSnippet />, pitched: true,
        caption: text("The chord jumps an octave or more up (▲) or down (▼) from the one before."),
        when: (facts) => facts.registerJumps, general: false },
    ],
  },
  {
    title: "How long",
    entries: [
      { id: "quarter", term: term("Filled note, stem"), glyph: snippet("quarter"),
        caption: (facts) => valueCaption(1, "quarter note", facts, false, "The blue line shows how long it lasts."), when: ({ used }) => used.quarter },
      { id: "half", term: term("Hollow note"), glyph: snippet("half"),
        caption: (facts) => valueCaption(2, "half note", facts), when: ({ used }) => used.half },
      { id: "whole", term: term("Hollow oval, no stem"), glyph: snippet("whole"),
        caption: (facts) => valueCaption(4, "whole note", facts), when: ({ used }) => used.whole },
      { id: "eighths", term: term("Beam or flag"), glyph: snippet("eighths"),
        caption: (facts) => valueCaption(0.5, "eighth notes", facts, true, facts.meter.compound ? "Three to a beat." : "Count “1 &”."),
        when: ({ used }) => used.eighths },
      { id: "sixteenths", term: term("Two beams"), glyph: snippet("sixteenths"),
        caption: (facts) => valueCaption(0.25, "sixteenth notes", facts, true, facts.meter.compound ? "" : "Count “1 e & a”."),
        when: ({ used }) => used.sixteenths },
      { id: "thirty-seconds", term: term("Three beams"), glyph: () => <ThirtySecondsSnippet />,
        caption: (facts) => valueCaption(0.125, "32nd notes", facts, true, "Very quick: four fill the time of one eighth."),
        when: ({ used }) => used.thirtySeconds, general: false },
      { id: "dotted", term: term("Dot"), glyph: snippet("dotted"),
        caption: text("Makes the note half as long again."), when: ({ used }) => used.dotted },
      { id: "tie", term: term("Letter in brackets"), glyph: snippet("tie"),
        caption: text("Keep holding the note; don't play it again."), when: ({ used }) => used.ties },
      { id: "triplet", term: term("Bracket with 3"), glyph: snippet("triplet"),
        caption: text("Three notes squeezed evenly into the space of two."), when: ({ used }) => used.triplets },
      { id: "swing", term: (facts) => swingName(facts), glyph: (facts) => <SwingSnippet label={swingName(facts)} />,
        caption: (facts) => {
          const unit = facts.used?.swingFeels.includes("16th") && !facts.used.swingFeels.includes("8th") ? "sixteenths" : "eighths";
          const straight = facts.used?.swingFeels.includes("off") ? " “Straight” turns it off again." : "";
          return `Written evenly, but play each pair of ${unit} long–short, about 2 : 1.${straight}`;
        },
        when: ({ used }) => used.swing, general: false },
      { id: "grace", term: term("Small letter"), glyph: snippet("grace"),
        caption: text("A quick grace note just before the main note."), when: ({ used }) => used.grace },
    ],
  },
  {
    title: "Silence",
    entries: [
      { id: "rest-short", term: term("Rest symbols"), glyph: snippet("rest-short"),
        caption: text("Silence for a beat or less."), when: ({ used }) => used.rests },
      { id: "rest-long", term: term("“rest” bracket"), glyph: snippet("rest-long"),
        caption: text("Silence for longer; the bracket shows how long."), when: ({ used }) => used.longRests },
      { id: "bar-rest", term: term("Rest block"), glyph: (facts) => <BarRestSnippet beatsText={barBeatsText(facts)} />,
        caption: text("A whole bar of silence; the caption counts its beats."), when: ({ used }) => used.barRests },
      { id: "multi-rest", term: term("Bar with a number"), glyph: snippet("multi-rest"),
        caption: text("Several empty bars in a row; the number says how many. While it plays, it counts the bars down."),
        when: ({ used }) => used.multiRests, general: false },
    ],
  },
  {
    title: "Words",
    entries: [
      { id: "hyphen", term: term("Hyphen"), glyph: snippet("hyphen"),
        caption: text("Splits one word across notes: al – ways."), when: ({ used }) => used.lyricHyphens },
      { id: "lyric-hold", term: term("Line after a word"), glyph: snippet("lyric-hold"),
        caption: text("Hold that syllable across the next notes."), when: ({ used }) => used.lyricHolds },
    ],
  },
  {
    title: "Drums",
    entries: [
      { id: "drum-grid", term: term("Drum rows"), glyph: (facts) => <DrumGridSnippet rows={facts.drumRows} />,
        caption: (facts) => {
          const rows = `Each row is one drum or cymbal: ${facts.drumRows.map((row) => `${row.code} ${row.name}`).join(", ")}.`;
          const kinds = hitKinds(facts);
          return kinds.length === 1 ? `${rows} ${HIT_CAPTIONS[kinds[0]!]}` : rows;
        },
        when: (facts) => facts.used.percussion && facts.drumRows.length > 0, general: false },
      { id: "drum-hits", term: term("Hit shapes"), glyph: (facts) => <DrumHitsSnippet kinds={hitKinds(facts)} />,
        caption: (facts) => hitKinds(facts).map((kind) => HIT_CAPTIONS[kind]).join(" "),
        when: (facts) => facts.used.percussion && hitKinds(facts).length > 1, general: false },
    ],
  },
  {
    title: "On the page",
    entries: [
      { id: "beats", term: term("Beat ruler"), glyph: (facts) => <BeatRulerSnippet beats={rulerBeats(facts)} parts={facts.meter.compound ? 3 : 2} />,
        caption: (facts) => facts.meter.compound
          ? `Numbered ticks mark the ${rulerBeats(facts)} beats in each bar; small ticks split each beat in three.`
          : `Numbered ticks mark the beats in each bar (${Array.from({ length: Math.min(rulerBeats(facts), 4) }, (_, index) => index + 1).join(" ")}${rulerBeats(facts) > 4 ? " …" : ""}); small ticks split them in half, “&”.` },
      { id: "meter", term: (facts) => `${facts.meter.beats} over ${facts.meter.unit}`,
        glyph: (facts) => <MeterSnippet beats={facts.meter.beats} unit={facts.meter.unit} />,
        caption: (facts) => meterCaption(facts) },
      { id: "tempo", term: (facts) => `♩ = ${Math.round(facts.tempoChange ?? 0)}`, glyph: (facts) => <TempoSnippet bpm={facts.tempoChange ?? 120} />,
        caption: text("The speed changes here, in beats per minute. Playback follows it."),
        when: (facts) => facts.tempoChange !== null, general: false },
      { id: "repeat", term: term("Repeat signs"), glyph: (facts) => <RepeatSnippet count={facts.repeatCount} />,
        caption: (facts) => `Play the bars between the signs again; ×${facts.repeatCount} says how many times in all. The score is written out once, so follow the bar numbers.`,
        when: ({ used }) => used.repeats, general: false },
      { id: "endings", term: term("1. and 2. brackets"), glyph: () => <EndingsSnippet />,
        caption: text("Endings: play the 1. bars the first time through, skip to the 2. bars on the repeat."),
        when: ({ used }) => used.endings, general: false },
      { id: "split", term: (facts) => `Dashed line and (${facts.splitBar ?? 9})`, glyph: (facts) => <SplitBarSnippet bar={facts.splitBar ?? 9} />,
        caption: (facts) => `Bar ${facts.splitBar ?? 9} is too wide for one line: it carries on at the start of the next line.`,
        when: (facts) => facts.splitBar !== null, general: false },
      { id: "playhead", term: term("Yellow"), glyph: snippet("playhead"), caption: text("The bar and note playing now.") },
    ],
  },
];

function swingName(facts: KeyFacts) {
  const feel = facts.used?.swingFeels.find((value) => value !== "off") ?? "8th";
  return feelLabel(feel) ?? "Swing eighths";
}

function rulerBeats(facts: KeyFacts) {
  return facts.meter.compound ? facts.meter.beats / 3 : facts.meter.beats;
}

function barBeatsText(facts: KeyFacts) {
  return formatBeats(rulerBeats(facts));
}

function meterCaption(facts: KeyFacts) {
  const { beats, unit, compound } = facts.meter;
  const unitName = UNIT_NAMES[unit] ?? `1/${unit} note`;
  const main = compound
    ? `${beats} ${unitName}s per bar, felt as ${beats / 3} beats of three.`
    : `${beats} ${beats === 1 ? "beat" : "beats"} per bar; ${unitName === "quarter note" ? "a" : "each"} ${unitName} gets one beat.`;
  if (facts.otherMeters.length === 0) return main;
  const others = facts.otherMeters.slice(0, 3).join(", ");
  return `${main} It changes to ${others} later; new numbers appear where it changes.`;
}

const UNIT_NAMES: Record<number, string> = { 1: "whole note", 2: "half note", 4: "quarter note", 8: "eighth note", 16: "sixteenth note" };

const HIT_ORDER: DrumHitKind[] = ["filled", "cross", "open", "ring"];
const HIT_CAPTIONS: Record<DrumHitKind, string> = {
  filled: "Dot: a drum hit.",
  cross: "Cross: a cymbal or closed hi-hat.",
  open: "Circle: open hi-hat or bell.",
  ring: "Small ring: side stick or rim.",
};

function hitKinds(facts: KeyFacts): DrumHitKind[] {
  return HIT_ORDER.filter((kind) => facts.drumRows.some((row) => row.kind === kind));
}

function parseMeter(meter: string | undefined) {
  const [beats, unit] = (meter ?? "4/4").split("/").map(Number);
  const b = beats && beats > 0 ? beats : 4;
  const u = unit && unit > 0 ? unit : 4;
  return { beats: b, unit: u, compound: isCompound({ timeSignature: { beats: b, unit: u } }) };
}

/** Everything the key needs to know about a part, from its data (split bars come from the page). */
export function keyFacts(track: ScoreTrack | null, splitBar: number | null = null): KeyFacts {
  if (!track) {
    return {
      used: null, meter: parseMeter("4/4"), otherMeters: [], tempoChange: null, drumRows: [], octaveGuide: null, splitBar: null,
      repeatCount: 2, chordRepeats: false, registerJumps: false,
    };
  }
  const used = usedSymbols(track);
  const plan = computeTrackPlan(track, 0);
  const tempos = [...tempoMarks(track).entries()].sort((a, b) => a[0] - b[0]);
  let octaveGuide: number | null = null;
  if (!plan.percussion) {
    for (const voice of plan.voices) {
      if (voice.kind !== "contour") continue;
      const boundaries = octaveBoundaries(voice.low, voice.high);
      if (boundaries.length) {
        // The guide nearest middle C reads most naturally.
        octaveGuide = boundaries.reduce((best, c) => Math.abs(c - 60) < Math.abs(best - 60) ? c : best);
        break;
      }
    }
  }
  const firstRepeat = track.measures.find((measure) => measure.repeatCount > 0);
  return {
    used,
    meter: parseMeter(used.meters[0]),
    otherMeters: used.meters.slice(1),
    tempoChange: tempos[0]?.[1] ?? null,
    drumRows: plan.drumRows.map(({ code, name, kind }) => ({ code, name, kind })),
    octaveGuide,
    splitBar,
    repeatCount: firstRepeat?.repeatCount ?? 2,
    chordRepeats: !plan.percussion && plan.voices.some((voice, index) => voice.kind === "chord"
      && track.measures.some((measure) => chordRepeatIds(measure.voices[index]?.beats ?? []).size > 0)),
    registerJumps: registerJumps(track, plan).size > 0,
  };
}

function visibleGroups(facts: KeyFacts): Group[] {
  const { used } = facts;
  return GROUPS.map((group) => ({
    ...group,
    entries: group.entries.filter((entry) => {
      if (!used) return entry.general ?? true;
      if (used.percussion && entry.pitched) return false;
      return entry.when ? entry.when({ ...facts, used }) : true;
    }),
  })).filter((group) => group.entries.length > 0)
    // Drum parts lead with the drum rows: that's what the page is made of.
    .sort((a, b) => Number(b.title === "Drums") - Number(a.title === "Drums"));
}

/**
 * The first bar the page currently splits across two lines (`data-cell-key`
 * "m9.1"), or null. Splits depend on the window width and zoom, so this reads
 * the rendered score and follows it as it reflows.
 */
function usePageSplitBar(track: ScoreTrack | null) {
  const [bar, setBar] = useState<number | null>(null);
  useEffect(() => {
    if (!track) {
      setBar(null);
      return;
    }
    const read = () => {
      const cell = window.document.querySelector('#score-page [data-cell-key^="m"][data-cell-key*="."]');
      const match = cell?.getAttribute("data-cell-key")?.match(/^m(\d+)\./);
      setBar(match ? Number(match[1]) : null);
    };
    read();
    const page = window.document.getElementById("score-page");
    if (!page || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(page);
    return () => observer.disconnect();
  }, [track]);
  return bar;
}

type NotationHelpContentProps = {
  /** When given, only the ideas this part uses are explained, in its own meter, drums and marks (S18, RS12). */
  track?: ScoreTrack | null;
};

/**
 * The reading key's content (V18/S18/RS12): a legend grid where every glyph is
 * drawn by the score's own primitives and every caption matches the open
 * part. Content only — ReadingKeySheet supplies the heading, close, Escape and focus.
 */
export function NotationHelpContent({ track = null }: NotationHelpContentProps) {
  const splitBar = usePageSplitBar(track);
  const facts = useMemo(() => keyFacts(track, splitBar), [track, splitBar]);
  const groups = useMemo(() => visibleGroups(facts), [facts]);
  return (
    <div className="notation-help-content">
      <p className="key-intro">
        {track?.isPercussion
          ? "Read left to right, like text. Each row is one drum; a mark on it is a hit, and the line underneath counts the beats."
          : "Read left to right, like text. Each letter is one note; the line under it shows the rhythm."}
        {track ? " Only the symbols this part uses are listed." : ""}
      </p>
      {groups.map((group) => (
        <section key={group.title} className="key-group" aria-label={group.title}>
          <h3 className="key-group-title">{group.title}</h3>
          <dl className="key-grid">
            {group.entries.map((entry) => {
              const name = entry.term(facts);
              return (
                <div key={entry.id} className="key-tile" data-key-entry={entry.id}>
                  <dt className="key-glyph">
                    {entry.glyph(facts)}
                    <span className="sr-only">{name}</span>
                  </dt>
                  <dd className="key-caption">
                    <span className="key-term" aria-hidden="true">{name}</span>
                    <span>{entry.caption(facts)}</span>
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}

type NotationHelpProps = {
  open: boolean;
  onClose: () => void;
  track?: ScoreTrack | null;
};

/**
 * Legacy inline panel (#notation-help), kept for embedding the key outside
 * the reader. The reader uses ReadingKeySheet, which renders
 * <NotationHelpContent track={…} />.
 */
export function NotationHelp({ open, onClose, track = null }: NotationHelpProps) {
  const section = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    section.current?.scrollIntoView({
      block: "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [open]);

  return (
    <section ref={section} id="notation-help" className="notation-help" hidden={!open} aria-labelledby="notation-help-title">
      <div className="notation-help-heading">
        <h2 id="notation-help-title">Reading key</h2>
        <button className="icon-button" type="button" aria-label="Close reading key" onClick={onClose}><X {...ICON} /></button>
      </div>
      <NotationHelpContent track={track} />
    </section>
  );
}
