import { useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { ICON } from "./icons";
import {
  AugmentationDots, CAP_HEIGHT, Extender, Flags, LyricHyphen, LyricText, NoteLabel, Notehead, RHYTHM, RhythmLine, RulerTick, Stem, TYPE,
  noteLabelMetrics, textWidth,
} from "./notation";

/**
 * A real, playable two-bar sample drawn with the score's own glyph primitives
 * (F15/V9): "Ode to Joy" bars 3–4 with the public-domain words of "Joyful,
 * Joyful". Callouts with leader lines explain letter, octave, rhythm and words.
 * Below 400px wide the bars stack and the callouts become lettered badges (a–d,
 * outlined so they never read as the numbered how-to steps) with a legend.
 */

type SampleNote = {
  name: string; octave: number; midi: number;
  /** Beats from the start of bar 3. */
  start: number; duration: number;
  kind: "quarter" | "dotted" | "eighth" | "half";
  lyric: string; hyphen?: boolean;
};

const NOTES: SampleNote[] = [
  { name: "C", octave: 4, midi: 60, start: 0, duration: 1, kind: "quarter", lyric: "God" },
  { name: "C", octave: 4, midi: 60, start: 1, duration: 1, kind: "quarter", lyric: "of" },
  { name: "D", octave: 4, midi: 62, start: 2, duration: 1, kind: "quarter", lyric: "glo", hyphen: true },
  { name: "E", octave: 4, midi: 64, start: 3, duration: 1, kind: "quarter", lyric: "ry," },
  { name: "E", octave: 4, midi: 64, start: 4, duration: 1.5, kind: "dotted", lyric: "Lord" },
  { name: "D", octave: 4, midi: 62, start: 5.5, duration: 0.5, kind: "eighth", lyric: "of" },
  { name: "D", octave: 4, midi: 62, start: 6, duration: 2, kind: "half", lyric: "love." },
];

const DESCRIPTION =
  "Two bars of Ode to Joy in letter notes: C4, C4, D4, E4, each a quarter note; then E4 dotted quarter, D4 eighth, and D4 half note. " +
  "Words under the notes: God of glo-ry, Lord of love.";

// Geometry (SVG user units = px at 100 %), following the score's lane model as
// used by the notation snippets: rhythm line 39 below the letter baseline, stems
// up to 9 below it, words 26 under the rhythm line, contour 2.4px per semitone.
const BAR_WIDTH = 214;
const FIRST_BAR_X = 20;
const MEDIAN_MIDI = 62;
/**
 * Onset x positions inside each bar (beats → px from the barline). Beat-true
 * where the words allow it, widened where a short note carries a word, the
 * same compromise the score layout makes.
 */
const BAR_ONSETS: [number, number][][] = [
  [[0, 28], [1, 74], [2, 120], [3, 166], [4, 206]],
  [[0, 28], [1.5, 100], [2, 146], [4, 206]],
];

type Layout = {
  width: number; height: number; viewBox: string;
  labelY: number;
};

const WIDE: Layout = { width: 520, height: 244, viewBox: "0 4 520 244", labelY: 132 };
/** Wide layout: the notation is drawn 18 % larger than the score's 100 % so it leads the page; callout text stays 13px. */
const WIDE_SCALE = 1.18;
const WIDE_OFFSET: [number, number] = [4 - FIRST_BAR_X * WIDE_SCALE, 70 - 94 * WIDE_SCALE];

/** Leader lines stop this far (px) short of the glyph they point at (RV18). */
const LEADER_CLEARANCE = 4;
const LEADER_DOT_R = 2.2;

/** Ink box of a note label centred at x with its letter baseline at y. */
function labelBox(note: SampleNote, x: number, y: number) {
  const metrics = noteLabelMetrics(note.name, note.octave);
  const left = x - metrics.width / 2;
  const digit = metrics.octave;
  return {
    letterCenter: left + metrics.letter.x + metrics.letter.width / 2,
    top: y - CAP_HEIGHT * metrics.size,
    /** Right edge and vertical middle of the octave digit. */
    digitRight: digit ? left + digit.x + textWidth(digit.text, metrics.octaveSize) : left + metrics.width,
    digitMiddle: digit ? y + digit.dy - (CAP_HEIGHT * metrics.octaveSize) / 2 : y - (CAP_HEIGHT * metrics.size) / 2,
  };
}
const NARROW_ROW_GAP = 132;
const NARROW: Layout = { width: 240, height: 266, viewBox: "6 88 240 266", labelY: 132 };

function noteX(start: number) {
  const bar = Math.min(BAR_ONSETS.length - 1, Math.floor(start / 4));
  const local = start - bar * 4;
  const points = BAR_ONSETS[bar]!;
  let x = points[points.length - 1]![1];
  for (let index = 1; index < points.length; index++) {
    const [t0, x0] = points[index - 1]!;
    const [t1, x1] = points[index]!;
    if (local <= t1) {
      x = x0 + ((local - t0) / (t1 - t0)) * (x1 - x0);
      break;
    }
  }
  return FIRST_BAR_X + bar * BAR_WIDTH + x;
}

/** x where a note's time ends, kept inside its own bar (a note ending on the barline stops at the bar's last slot). */
function noteEndX(note: SampleNote) {
  const bar = Math.floor(note.start / 4);
  const localEnd = note.start + note.duration - bar * 4;
  if (localEnd >= 4) return FIRST_BAR_X + bar * BAR_WIDTH + BAR_ONSETS[bar]![BAR_ONSETS[bar]!.length - 1]![1];
  return noteX(note.start + note.duration);
}

function contourOffset(midi: number) {
  return Math.max(-34, Math.min(34, (midi - MEDIAN_MIDI) * 2.4));
}

function noteFrequency(midi: number) {
  return 440 * 2 ** ((midi - 69) / 12);
}

const SECONDS_PER_BEAT = 60 / 100;

/** Plays the sample with a soft triangle voice and reports the sounding note index (−1 = none). */
function useSamplePlayer() {
  const [current, setCurrent] = useState<number | null>(null);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);

  function stop() {
    stopRef.current?.();
    stopRef.current = null;
    setCurrent(null);
  }

  function play() {
    stop();
    const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const master = context.createGain();
    master.gain.value = 0.28;
    master.connect(context.destination);
    const t0 = context.currentTime + 0.08;
    for (const note of NOTES) {
      const start = t0 + note.start * SECONDS_PER_BEAT;
      const length = note.duration * SECONDS_PER_BEAT;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "triangle";
      oscillator.frequency.value = noteFrequency(note.midi);
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(1, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.45, start + 0.22);
      gain.gain.setTargetAtTime(0, start + length * 0.92, 0.035);
      oscillator.connect(gain).connect(master);
      oscillator.start(start);
      oscillator.stop(start + length + 0.3);
    }
    const end = t0 + 8 * SECONDS_PER_BEAT;
    let frame = 0;
    const tick = () => {
      const beat = (context.currentTime - t0) / SECONDS_PER_BEAT;
      if (context.currentTime >= end + 0.15) {
        stop();
        return;
      }
      const index = NOTES.findIndex((note) => beat >= note.start && beat < note.start + note.duration);
      setCurrent(index);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    setCurrent(-1);
    stopRef.current = () => {
      cancelAnimationFrame(frame);
      void context.close();
    };
  }

  return { current, playing: current !== null, play, stop };
}

function useNarrow(threshold: number) {
  const ref = useRef<HTMLElement | null>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width < threshold);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [threshold]);
  return { ref, narrow };
}

type Callout = {
  n: number;
  text: string;
  /** Point on the notation. */
  target: [number, number];
  /** Text anchor point (wide layout). */
  label: [number, number];
  anchor: "start" | "end";
  /** Leave the target sideways first (to avoid crossing the letter). */
  approach?: "right";
};

/** Callouts are lettered (a–d) so they never read as a continuation of the numbered how-to steps. */
function calloutLetter(n: number) {
  return String.fromCharCode(96 + n);
}

export function NotationSample() {
  const { ref, narrow } = useNarrow(400);
  const { current, playing, play, stop } = useSamplePlayer();
  const layout = narrow ? NARROW : WIDE;
  const { labelY } = layout;
  const headY = labelY + 39;
  const stemTop = labelY + 9;
  const lyricY = headY + 26;
  const barTop = labelY - 38;
  const barBottom = headY + 12;

  const first = NOTES[0]!;
  const second = NOTES[1]!;
  const fourth = NOTES[3]!;
  const last = NOTES[6]!;
  // Targets are in notation coordinates; the wide layout maps them through its scale.
  const toView = ([x, y]: [number, number]): [number, number] =>
    narrow ? [x, y] : [WIDE_OFFSET[0] + x * WIDE_SCALE, WIDE_OFFSET[1] + y * WIDE_SCALE];
  const firstBox = labelBox(first, noteX(first.start), labelY - contourOffset(first.midi));
  const fourthBox = labelBox(fourth, noteX(fourth.start), labelY - contourOffset(fourth.midi));
  const clear = LEADER_CLEARANCE + LEADER_DOT_R;
  const callouts: Callout[] = [
    { n: 1, text: "Letter = the note to play", target: [firstBox.letterCenter, firstBox.top - clear], label: [4, 22], anchor: "start" },
    { n: 2, text: "Small number = octave (C4 is middle C)", target: [fourthBox.digitRight + clear, fourthBox.digitMiddle], approach: "right", label: [WIDE.width - 4, 46], anchor: "end" },
    { n: 3, text: "Shape + line = how long", target: [noteX(second.start) + 22, headY], label: [4, 238], anchor: "start" },
    { n: 4, text: "Words sit under their notes", target: [noteX(last.start) + 12, lyricY + 4], label: [WIDE.width - 4, 238], anchor: "end" },
  ];

  const renderBar = (bar: number) => {
    const x0 = FIRST_BAR_X + bar * BAR_WIDTH;
    const notes = NOTES.map((note, index) => ({ note, index })).filter(({ note }) => Math.floor(note.start / 4) === bar);
    const sounding = current !== null && current >= 0 && Math.floor(NOTES[current]!.start / 4) === bar ? NOTES[current]! : null;
    return (
      <>
        {/* Highlight wash on the sounding note (the score's "now" colour). */}
        {sounding && <rect className="sample-now" x={noteX(sounding.start) - 17} y={barTop + 14} width={34} height={lyricY + 10 - barTop - 14} rx={4} />}
        <path className="nt-barline" d={`M ${x0} ${barTop} V ${barBottom}`} strokeWidth={1.2} />
        <path className="nt-barline" d={`M ${x0 + BAR_WIDTH} ${barTop} V ${barBottom}`} strokeWidth={1.2} />
        <text className="nt-muted" x={x0 + 5} y={barTop + 10} fontSize={TYPE.barNumber} fontWeight={600}>{bar + 3}</text>
        <RhythmLine x1={x0 + 8} x2={x0 + BAR_WIDTH - 8} y={headY} />
        {[0, 1, 2, 3].map((beat) => <RulerTick key={beat} x={noteX(bar * 4 + beat)} y={headY} major />)}
        {notes.map(({ note, index }) => {
          const x = noteX(note.start);
          const y = labelY - contourOffset(note.midi);
          const end = noteEndX(note);
          return (
            <g key={index} className={current === index ? "sample-note is-current" : "sample-note"}>
              <NoteLabel name={note.name} octave={note.octave} x={x} y={y} />
              <Notehead x={x} y={headY} kind={note.kind === "half" ? "hollow" : "filled"} />
              <Stem x={x} headY={headY} topY={stemTop} />
              {note.kind === "eighth" && <Flags x={x} topY={stemTop} count={1} />}
              {note.kind === "dotted" && <AugmentationDots x={x} y={headY} count={1} />}
              <Extender x1={x + RHYTHM.headRx + (note.kind === "dotted" ? 14 : 2)} x2={end - 6} y={headY} />
              <LyricText x={x} y={lyricY} text={note.lyric} />
              {note.hyphen && <LyricHyphen x={(x + noteX(NOTES[index + 1]!.start)) / 2 + 4} y={lyricY} />}
            </g>
          );
        })}
        {narrow && callouts.filter((callout) => (callout.n === 4 ? 1 : 0) === bar).map((callout) => {
          const [tx, ty] = callout.target;
                    // Badge placement per callout, chosen to stay clear of letters, stems and words.
          const [bx, by] = callout.n === 1 ? [tx + 4, ty - 8]
            : callout.n === 2 ? [tx + 8, ty - 14]
            : callout.n === 3 ? [tx + 1, headY - 14]
            : [tx + 24, ty - 9];
          return (
            <g key={callout.n} className="sample-callout" aria-hidden="true">
              <circle className="sample-badge" cx={bx} cy={by} r={9} />
              <text className="sample-badge-text" x={bx} y={by + 3.5} textAnchor="middle" fontSize={11} fontWeight={800}>{calloutLetter(callout.n)}</text>
            </g>
          );
        })}
      </>
    );
  };

  return (
    <figure ref={ref} className={`notation-sample${narrow ? " is-narrow" : ""}${playing ? " is-playing" : ""}`}>
      <svg
        className="notation-glyph notation-sample-svg"
        viewBox={layout.viewBox}
        role="img"
        aria-label={DESCRIPTION}
        style={{ aspectRatio: `${layout.width} / ${layout.height}` }}
      >
        <g transform={narrow ? undefined : `translate(${WIDE_OFFSET[0]} ${WIDE_OFFSET[1]}) scale(${WIDE_SCALE})`}>
          <g>{renderBar(0)}</g>
          <g transform={narrow ? `translate(${-BAR_WIDTH} ${NARROW_ROW_GAP})` : undefined}>{renderBar(1)}</g>
        </g>

        {/* Callouts with leader lines (wide layout). */}
        {!narrow && callouts.map((callout) => {
          const [tx, ty] = toView(callout.target);
          const [lx, ly] = callout.label;
          const textBelow = ly > ty;
          const elbowY = textBelow ? ly - 16 : ly + 8;
          return (
            <g key={callout.n} className="sample-callout" aria-hidden="true">
              <path className="sample-leader" d={callout.approach === "right"
                ? `M ${tx} ${ty} H ${tx + 14} V ${elbowY} H ${lx + (callout.anchor === "start" ? 6 : -6)}`
                : `M ${tx} ${ty} V ${elbowY} H ${lx + (callout.anchor === "start" ? 6 : -6)}`} />
              <circle className="sample-leader-dot" cx={tx} cy={ty} r={LEADER_DOT_R} />
              <text className="sample-callout-text" x={lx} y={ly} textAnchor={callout.anchor} fontSize={13}>
                {callout.text}
              </text>
            </g>
          );
        })}
      </svg>
      {narrow && (
        <ol className="notation-sample-legend">
          {callouts.map((callout) => <li key={callout.n}>{callout.text}</li>)}
        </ol>
      )}
      <figcaption className="notation-sample-caption">
        <button
          className="button notation-sample-play"
          type="button"
          onClick={playing ? stop : play}
          aria-label={playing ? "Stop the sample" : "Hear the sample"}
        >
          {playing ? <Square {...ICON} /> : <Play {...ICON} />}
          <span>{playing ? "Stop" : "Hear it"}</span>
        </button>
        <span><cite>Ode to Joy</cite>, bars 3–4</span>
      </figcaption>
    </figure>
  );
}
