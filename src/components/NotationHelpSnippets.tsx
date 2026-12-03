/**
 * Reading-key drawings that depend on the open part (RS12): its meter, tempo
 * changes, drum kit, octave guides, repeats. Built from the score's own glyph
 * primitives (components/notation) with the same lane geometry as
 * NotationSnippet, so each tile looks like the page it explains.
 */
import type { ReactNode } from "react";
import {
  Beam, ChordRepeat, DrumHit, Extender, Flags, GlyphSvg, NoteLabel, RegisterMark, textWidth, Notehead, RhythmLine, RulerTick, Stem, TYPE, TempoMark,
  TimeSignature, WholeRest, stemX, RHYTHM,
} from "./notation";
import type { DrumHitKind } from "./notation";

// Lane geometry shared with components/notation/snippets.tsx.
const LETTER_Y = 22;
const STEM_TOP = 31;
const HEAD_Y = 61;
const GAP = 5;

function Frame({ width, height = 82, viewBox, scale = 1, children }: {
  width: number; height?: number; viewBox?: string; scale?: number; children: ReactNode;
}) {
  return <GlyphSvg width={Math.round(width * scale)} height={Math.round(height * scale)} viewBox={viewBox ?? `0 0 ${width} ${height}`}
    className="notation-snippet">{children}</GlyphSvg>;
}

type Note = { x: number; name: string; octave?: number; head?: "filled" | "hollow" | null; end: number; flags?: number };

function Column({ note, letterY = LETTER_Y }: { note: Note; letterY?: number }) {
  const head = note.head === undefined ? "filled" : note.head;
  return <g>
    <NoteLabel name={note.name} octave={note.octave ?? 4} x={note.x} y={letterY} />
    {head && <Notehead x={note.x} y={HEAD_Y} kind={head} />}
    {head && <Stem x={note.x} headY={HEAD_Y} topY={STEM_TOP} />}
    {head && note.flags ? <Flags x={note.x} topY={STEM_TOP} count={note.flags} /> : null}
    <Extender x1={head ? note.x + RHYTHM.headRx + 2 : note.x - GAP} x2={note.end - GAP} y={HEAD_Y} />
  </g>;
}

/** The score's beat ruler: numbered ticks on the beats, small unnumbered ticks splitting each beat (2 or 3 parts). */
function Ruler({ x0, beat, beats, parts = 2, numbers = true }: { x0: number; beat: number; beats: number; parts?: number; numbers?: boolean }) {
  const ticks: ReactNode[] = [];
  for (let index = 0; index < beats; index++) {
    const x = x0 + index * beat;
    ticks.push(<RulerTick key={`b${index}`} x={x} y={HEAD_Y} major label={numbers ? String(index + 1) : undefined} />);
    for (let part = 1; part < parts; part++) {
      ticks.push(<RulerTick key={`s${index}-${part}`} x={x + beat * part / parts} y={HEAD_Y} major={false} />);
    }
  }
  return <g>
    <RhythmLine x1={x0 - 8} x2={x0 + beats * beat} y={HEAD_Y} />
    {ticks}
  </g>;
}

function beams(xs: number[], levels: number) {
  return Array.from({ length: levels }, (_, level) => <Beam key={level} x1={stemX(xs[0] ?? 0)} x2={stemX(xs[xs.length - 1] ?? 0)}
    topY={STEM_TOP} level={level} />);
}

const barline = (x: number, top = 4, bottom = 72, dashed = false) =>
  <path className="nt-barline" d={`M ${x} ${top} V ${bottom}`} strokeWidth={1.25} strokeDasharray={dashed ? "4 3" : undefined} />;

/** Time signature with the part's own numbers. */
export function MeterSnippet({ beats, unit }: { beats: number; unit: number }) {
  return <Frame width={36} height={52}>
    <TimeSignature x={18} y={22} beats={beats} unit={unit} size={20} />
  </Frame>;
}

/** Beat ruler for the part's meter: simple meters split beats in two, compound meters in three. */
export function BeatRulerSnippet({ beats, parts }: { beats: number; parts: number }) {
  const shown = Math.min(beats, 6);
  const beat = Math.min(44, Math.round(176 / shown));
  const width = 18 + shown * beat + 12;
  return <Frame width={width} height={34} viewBox={`0 ${HEAD_Y - 10} ${width} 34`}>
    <Ruler x0={18} beat={beat} beats={shown} parts={parts} />
  </Frame>;
}

/** Four 32nd notes (three beams) fill half a beat; an eighth takes the other half. */
export function ThirtySecondsSnippet() {
  const beat = 224;
  const x0 = 18;
  const step = beat / 8;
  const xs = [0, 1, 2, 3].map((index) => x0 + index * step);
  const names: [string, number][] = [["A", 4], ["B", 4], ["C", 5], ["D", 5]];
  return <Frame width={x0 + beat + 18} scale={0.86}>
    <Ruler x0={x0} beat={beat} beats={1} />
    {xs.map((x, index) => <Column key={x} note={{ x, name: names[index]![0], octave: names[index]![1], end: x + step }} />)}
    {beams(xs, 3)}
    <Column note={{ x: x0 + beat / 2, name: "E", octave: 5, flags: 1, end: x0 + beat }} />
  </Frame>;
}

/** "Swing eighths" over an evenly written pair, and how it's played: long–short. */
export function SwingSnippet({ label }: { label: string }) {
  const x0 = 18;
  const pair = [x0, x0 + 34];
  const playX = 128;
  return <Frame width={236} height={82} scale={0.9}>
    <text className="nt-muted nt-caption-italic" x={2} y={12} fontSize={TYPE.expression}>{label}</text>
    {pair.map((x, index) => <g key={x}>
      <NoteLabel name={index === 0 ? "G" : "A"} octave={4} x={x} y={LETTER_Y + 10} />
      <Notehead x={x} y={HEAD_Y} kind="filled" />
      <Stem x={x} headY={HEAD_Y} topY={STEM_TOP + 10} />
    </g>)}
    <Beam x1={stemX(pair[0]!)} x2={stemX(pair[1]!)} topY={STEM_TOP + 10} />
    <text className="nt-muted" x={96} y={HEAD_Y - 10} fontSize={16} fontWeight={600} textAnchor="middle">≈</text>
    {/* Played: the first of each pair long (2 parts), the second short (1 part). */}
    <RhythmLine x1={playX - 8} x2={playX + 96} y={HEAD_Y} />
    <RulerTick x={playX} y={HEAD_Y} major />
    <RulerTick x={playX + 96} y={HEAD_Y} major />
    <NoteLabel name="G" octave={4} x={playX} y={LETTER_Y + 10} />
    <Notehead x={playX} y={HEAD_Y} kind="filled" />
    <Extender x1={playX + RHYTHM.headRx + 2} x2={playX + 64 - GAP} y={HEAD_Y} />
    <NoteLabel name="A" octave={4} x={playX + 64} y={LETTER_Y + 10} />
    <Notehead x={playX + 64} y={HEAD_Y} kind="filled" />
    <Extender x1={playX + 64 + RHYTHM.headRx + 2} x2={playX + 96 - GAP} y={HEAD_Y} />
    <text className="nt-muted" x={playX + 32} y={HEAD_Y + 17} fontSize={TYPE.beatNumber} fontWeight={600} textAnchor="middle">long</text>
    <text className="nt-muted" x={playX + 80} y={HEAD_Y + 17} fontSize={TYPE.beatNumber} fontWeight={600} textAnchor="middle">short</text>
  </Frame>;
}

/** The tempo mark exactly as printed over a bar. */
export function TempoSnippet({ bpm }: { bpm: number }) {
  return <Frame width={84} height={30} viewBox="0 0 84 30">
    <TempoMark x={4} y={23} bpm={bpm} />
  </Frame>;
}

/** A bar too wide for the line: dashed end, then "(9)" where it carries on. */
export function SplitBarSnippet({ bar }: { bar: number }) {
  const left = 4;
  const right = 134;
  return <Frame width={244} height={92} viewBox="0 -10 244 92" scale={0.9}>
    {/* End of the first line. */}
    <text className="nt-muted" x={left + 4} y={-1} fontSize={TYPE.barNumber} fontWeight={600}>{bar}</text>
    <Ruler x0={left + 22} beat={36} beats={2} numbers={false} />
    <Column note={{ x: left + 22, name: "E", end: left + 58 }} />
    <Column note={{ x: left + 58, name: "D", end: left + 94 }} />
    {barline(left + 98, 2, 72, true)}
    <text className="nt-muted" x={left + 112} y={HEAD_Y - 24} fontSize={16} fontWeight={600}>↵</text>
    {/* Start of the next line. */}
    {barline(right, 2, 72)}
    <text className="nt-muted" x={right + 4} y={-1} fontSize={TYPE.barNumber} fontWeight={600}>({bar})</text>
    <Ruler x0={right + 22} beat={36} beats={2} numbers={false} />
    <Column note={{ x: right + 22, name: "C", end: right + 58 }} />
    <Column note={{ x: right + 58, name: "D", head: "hollow", end: right + 102 }} />
  </Frame>;
}

/** An octave guide: dotted line with "C4 ▲" in the margin (as in the score's gutter); notes above it are C4 or higher. */
export function OctaveGuideSnippet({ c }: { c: number }) {
  const octave = c / 12 - 1;
  const guideY = 44;
  const notes: [string, number, number, number][] = [
    // name, octave, x, baseline
    ["A", octave - 1, 64, guideY + 24],
    ["B", octave - 1, 100, guideY + 18],
    ["D", octave, 136, guideY - 9],
    ["E", octave, 172, guideY - 15],
  ];
  // The guide breaks around letters it would cross (as on the page).
  const gaps = notes.filter(([, , , y]) => Math.abs(y - guideY) < 6);
  let cursor = 44;
  const segments: [number, number][] = [];
  for (const [, , x] of gaps) {
    segments.push([cursor, x - 14]);
    cursor = x + 14;
  }
  segments.push([cursor, 196]);
  return <Frame width={200} height={80}>
    <text className="nt-muted" x={2} y={guideY + 3.6} fontSize={10} fontWeight={700}>C{octave}</text>
    <path className="nt-muted" d={`M ${3 + textWidth(`C${octave}`, 10)} ${guideY + 2.5} l 2.8 -5.5 l 2.8 5.5 Z`} />
    {segments.map(([x1, x2]) => <path key={x1} className="nt-guide" d={`M ${x1} ${guideY} H ${x2}`} strokeDasharray="2 4" strokeWidth={1} />)}
    {notes.map(([name, oct, x, y]) => <NoteLabel key={x} name={name} octave={oct} x={x} y={y} />)}
  </Frame>;
}

/** A single empty bar: the rest block with its beat count, as on the page. */
export function BarRestSnippet({ beatsText }: { beatsText: string }) {
  return <Frame width={150} height={82}>
    {barline(2, 6, 74)}
    {barline(148, 6, 74)}
    <WholeRest x={75} y={HEAD_Y - 8} />
    <text className="nt-muted" x={75} y={HEAD_Y + 17} fontSize={TYPE.caption} fontWeight={600} textAnchor="middle">Rest · {beatsText}</text>
  </Frame>;
}

/** Repeat barlines (thick–thin with dots) around a bar, with the play count. */
export function RepeatSnippet({ count }: { count: number }) {
  const width = 176;
  const dotsY = [HEAD_Y - 22, HEAD_Y - 10];
  return <Frame width={width} height={82}>
    <path className="nt-stroke" d={`M 2 6 V 74`} strokeWidth={4} />
    <path className="nt-stroke" d={`M 7 6 V 74`} strokeWidth={1.25} />
    {dotsY.map((y) => <circle key={`l${y}`} className="nt-ink" cx={13} cy={y} r={2.2} />)}
    <Ruler x0={34} beat={50} beats={2} numbers={false} />
    <Column note={{ x: 34, name: "G", end: 84 }} />
    <Column note={{ x: 84, name: "A", end: 134 }} />
    {dotsY.map((y) => <circle key={`r${y}`} className="nt-ink" cx={width - 13} cy={y} r={2.2} />)}
    <path className="nt-stroke" d={`M ${width - 7} 6 V 74`} strokeWidth={1.25} />
    <path className="nt-stroke" d={`M ${width - 2} 6 V 74`} strokeWidth={4} />
    <text className="nt-ink" x={width - 6} y={0} fontSize={TYPE.caption} fontWeight={700} textAnchor="end">×{count}</text>
  </Frame>;
}

/** First and second endings: "1." and "2." brackets over consecutive bars. */
export function EndingsSnippet() {
  const bar = 96;
  return <Frame width={2 * bar + 8} height={82} viewBox={`0 -14 ${2 * bar + 8} 82`}>
    {[0, 1].map((index) => {
      const x = 4 + index * bar;
      return <g key={index}>
        <path className="nt-stroke" d={`M ${x + 6} 4 V -6 H ${x + bar - 10}`} fill="none" strokeWidth={1} />
        <text className="nt-ink" x={x + 10} y={6} fontSize={TYPE.caption} fontWeight={700}>{index + 1}.</text>
        <RhythmLine x1={x + 8} x2={x + bar - 4} y={HEAD_Y - 14} />
        <NoteLabel name={index === 0 ? "D" : "G"} octave={4} x={x + 30} y={LETTER_Y + 14} />
        <Notehead x={x + 30} y={HEAD_Y - 14} kind="hollow" />
        <Stem x={x + 30} headY={HEAD_Y - 14} topY={STEM_TOP + 2} />
        <Extender x1={x + 30 + RHYTHM.headRx + 2} x2={x + bar - 10} y={HEAD_Y - 14} />
        {barline(x + bar, 8, 60)}
      </g>;
    })}
    {barline(4, 8, 60)}
  </Frame>;
}

export type KeyDrumRow = { code: string; name: string; kind: DrumHitKind };

/** Hits for a row in the demo bar, chosen by what the instrument usually plays. */
function demoHits(row: KeyDrumRow, index: number): number[] {
  if (row.code === "BD") return [0, 2, 2.5];
  if (row.code === "SN" || row.code === "RS" || row.code === "CL") return [1, 3];
  if (row.kind === "cross" && index === 0) return [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5];
  if (row.kind === "cross") return [0, 1, 2, 3];
  if (row.kind === "open") return [1.5, 3.5];
  return [3, 3.5];
}

/** The part's own drum rows (up to five), each with its code and hit shape. */
export function DrumGridSnippet({ rows }: { rows: KeyDrumRow[] }) {
  const shown = rows.slice(0, 5);
  const beat = 40;
  const x0 = 34;
  const step = 18;
  const rulerY = 18 + shown.length * step;
  const height = rulerY + 22;
  return <Frame width={x0 + 4 * beat + 8} height={height}>
    {shown.map((row, index) => {
      const y = 18 + index * step;
      return <g key={row.code}>
        <path className="nt-guide" d={`M ${x0 - 8} ${y} H ${x0 + 4 * beat}`} strokeWidth={1} />
        <text className="nt-muted" x={2} y={y + 4} fontSize={TYPE.drumCode} fontWeight={700}>{row.code}</text>
        {demoHits(row, index).map((at) => <DrumHit key={at} x={x0 + at * beat} y={y} kind={row.kind} />)}
      </g>;
    })}
    <g transform={`translate(0 ${rulerY - HEAD_Y})`}>
      <Ruler x0={x0} beat={beat} beats={4} />
    </g>
  </Frame>;
}

const HIT_NAMES: Record<DrumHitKind, string> = { filled: "drum", cross: "cymbal", open: "open", ring: "rim" };

/** The hit shapes this part uses, side by side with a one-word name. */
export function DrumHitsSnippet({ kinds }: { kinds: DrumHitKind[] }) {
  const step = 46;
  return <Frame width={kinds.length * step + 4} height={48}>
    {kinds.map((kind, index) => {
      const x = 24 + index * step;
      return <g key={kind}>
        <DrumHit x={x} y={16} kind={kind} />
        <text className="nt-muted" x={x} y={42} fontSize={TYPE.beatNumber} fontWeight={600} textAnchor="middle">{HIT_NAMES[kind]}</text>
      </g>;
    })}
  </Frame>;
}

const STACK_STEP = 22;

function Stack({ x, notes, bottom }: { x: number; notes: [string, number][]; bottom: number }) {
  return <g>{notes.map(([name, octave], index) => <NoteLabel key={index} name={name} octave={octave} x={x} y={bottom - index * STACK_STEP} />)}</g>;
}

/** A chord, then the same chord again drawn as a simile mark. */
export function ChordRepeatSnippet() {
  const bottom = 74;
  const chord: [string, number][] = [["C", 4], ["E", 4], ["G", 4]];
  return <Frame width={130} height={84} scale={0.9}>
    <Stack x={30} notes={chord} bottom={bottom} />
    <ChordRepeat x={96} y={bottom - STACK_STEP - 6} />
  </Frame>;
}

/** A chord whose lowest note jumps an octave up gets a small ▲ beside it (▼ for down). */
export function RegisterJumpSnippet() {
  const bottom = 74;
  return <Frame width={140} height={84} scale={0.9}>
    <Stack x={34} notes={[["C", 3], ["G", 3], ["E", 4]]} bottom={bottom} />
    <Stack x={104} notes={[["C", 4], ["G", 4], ["E", 5]]} bottom={bottom} />
    <RegisterMark x={104 - 16} y={bottom - 6} direction="up" />
  </Frame>;
}
