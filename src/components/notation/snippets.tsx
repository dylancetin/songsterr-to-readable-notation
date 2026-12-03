/**
 * <NotationSnippet kind="…" /> — small, self-contained drawings of one notation
 * idea each, built from the same glyph primitives the score uses. Intended for
 * the reading key and onboarding. Captions are the caller's job; pass `title`
 * for an accessible name (otherwise the drawing is aria-hidden).
 */
import type { ReactNode } from "react";
import {
  AugmentationDots, Beam, DrumHit, Extender, Flags, GlyphSvg, GraceSlash, LongRest, LyricExtender, LyricHyphen, LyricText,
  MultiRestBar, NoteLabel, Notehead, RestSymbol, RhythmLine, RulerTick, Stem, TimeSignature, TupletBracket,
} from "./glyphs";
import { RHYTHM, TYPE, noteLabelMetrics, stemX, textWidth } from "./metrics";
import type { NoteheadKind } from "./glyphs";

export type SnippetKind =
  | "note-name" | "contour" | "octave-ruler" | "chord"
  | "quarter" | "half" | "whole" | "eighths" | "sixteenths" | "dotted" | "tie" | "triplet" | "grace"
  | "rest-short" | "rest-long" | "multi-rest" | "time-signature" | "beats"
  | "lyric-hold" | "hyphen" | "playhead" | "drum-grid";

// Shared lane geometry for snippets (mirrors the score's lane layout).
const LETTER_Y = 22;
const STEM_TOP = 31;
const HEAD_Y = 61;
const GAP = 5;

type Note = { x: number; name?: string; octave?: number; head?: NoteheadKind | null; end: number; flags?: number; dots?: number; tied?: boolean; letterY?: number };

function Column({ note }: { note: Note }) {
  const head = note.head === undefined ? "filled" : note.head;
  return <g>
    {note.name && <NoteLabel name={note.name} octave={note.octave ?? 4} x={note.x} y={note.letterY ?? LETTER_Y}
      labelStyle={note.tied ? "tied" : "normal"} />}
    {head && <Notehead x={note.x} y={HEAD_Y} kind={head} />}
    {head && head !== "whole" && <Stem x={note.x} headY={HEAD_Y} topY={STEM_TOP} />}
    {head && note.flags ? <Flags x={note.x} topY={STEM_TOP} count={note.flags} /> : null}
    {head && note.dots ? <AugmentationDots x={note.x} y={HEAD_Y} count={note.dots} /> : null}
    <Extender x1={head ? note.x + RHYTHM.headRx + 2 : note.x - GAP} x2={note.end - GAP} y={HEAD_Y} />
  </g>;
}

function Ruler({ x0, beat, beats, subdivide = false, numbers = true }: { x0: number; beat: number; beats: number; subdivide?: boolean; numbers?: boolean }) {
  const ticks: ReactNode[] = [];
  for (let index = 0; index < beats; index++) {
    const x = x0 + index * beat;
    ticks.push(<RulerTick key={`b${index}`} x={x} y={HEAD_Y} major label={numbers ? String(index + 1) : undefined} />);
    if (subdivide) ticks.push(<RulerTick key={`s${index}`} x={x + beat / 2} y={HEAD_Y} major={false} label={numbers ? "&" : undefined} />);
  }
  return <g>
    <RhythmLine x1={x0 - 8} x2={x0 + beats * beat} y={HEAD_Y} />
    {ticks}
  </g>;
}

function Frame({ width, height = 82, title, children }: { width: number; height?: number; title?: string; children: ReactNode }) {
  return <GlyphSvg width={width} height={height} title={title} className="notation-snippet">{children}</GlyphSvg>;
}

function beamed(xs: number[], levels: number) {
  return Array.from({ length: levels }, (_, level) => <Beam key={level} x1={stemX(xs[0] ?? 0)} x2={stemX(xs[xs.length - 1] ?? 0)}
    topY={STEM_TOP} level={level} />);
}

export function NotationSnippet({ kind, title }: { kind: SnippetKind; title?: string }) {
  switch (kind) {
    case "note-name":
      return <GlyphSvg width={74} height={34} viewBox="0 -26 74 34" title={title} className="notation-snippet">
        <NoteLabel name="C♯" octave={4} x={37} y={0} scale={1.35} />
      </GlyphSvg>;
    case "contour": {
      // Letters sit on letter-name steps (7 px each), as in the score: C and C♯ share a height.
      const notes: [string, number][] = [["G", 3], ["B", 3], ["D", 4], ["G", 4], ["E", 4]];
      const STEPS: Record<string, number> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
      const step = (name: string, octave: number) => (STEPS[name] ?? 0) + 7 * octave;
      const low = step("G", 3);
      const centre = (value: number) => 66 - (value - low) * 7;
      const guideY = centre(step("C", 4) - 0.5);
      const label = textWidth("C4", 12);
      // The line breaks around letters it would cross, as in the score.
      let cursor = 30;
      let d = "";
      notes.forEach(([name, octave], index) => {
        const baseline = centre(step(name, octave)) + TYPE.letter * 0.36;
        if (guideY < baseline - TYPE.letter * 0.88 - 2 || guideY > baseline + 4) return;
        const half = noteLabelMetrics(name, octave).width / 2 + 3;
        const x = 52 + index * 34;
        if (x - half > cursor + 4) d += `M ${cursor} ${guideY} H ${x - half} `;
        cursor = x + half;
      });
      d += `M ${cursor} ${guideY} H 196`;
      return <Frame width={200} height={84} title={title}>
        <path className="nt-guide" d={d} strokeDasharray="2 4" strokeWidth={1} />
        <text className="nt-muted" x={1} y={guideY + 4.3} fontSize={12} fontWeight={700}>C4</text>
        <path className="nt-muted" d={`M ${2 + label} ${guideY + 2.5} l 2.8 -5.5 l 2.8 5.5 Z`} />
        {notes.map(([name, octave], index) => <NoteLabel key={index} name={name} octave={octave} x={52 + index * 34}
          y={centre(step(name, octave)) + TYPE.letter * 0.36} />)}
      </Frame>;
    }
    case "octave-ruler": {
      const labels: [number, number][] = [[3, 70], [4, 44], [5, 18]];
      return <Frame width={170} height={80} title={title}>
        {labels.map(([octave, y]) => <g key={octave}>
          <path className="nt-guide" d={`M 4 ${y - 6} H 166`} strokeDasharray="2 3" strokeWidth={1} />
          <NoteLabel name="C" octave={octave} x={30 + (octave - 3) * 52} y={y} />
        </g>)}
      </Frame>;
    }
    case "chord":
      return <Frame width={70} height={96} title={title}>
        <g transform="translate(0 14)">
          {[["G", 0], ["E", 1], ["C", 2]].map(([name, index]) => <NoteLabel key={String(name)} name={String(name)} octave={4}
            x={30} y={LETTER_Y - 24 * (2 - Number(index))} />)}
          <Notehead x={30} y={HEAD_Y} kind="filled" />
          <Stem x={30} headY={HEAD_Y} topY={STEM_TOP} />
          <Extender x1={30 + RHYTHM.headRx + 2} x2={64} y={HEAD_Y} />
        </g>
      </Frame>;
    case "quarter":
    case "half":
    case "whole": {
      const beats = kind === "quarter" ? 2 : kind === "half" ? 3 : 4;
      const beat = kind === "whole" ? 30 : 40;
      const length = kind === "quarter" ? 1 : kind === "half" ? 2 : 4;
      const x0 = 18;
      return <Frame width={x0 + beats * beat + 6} title={title}>
        <Ruler x0={x0} beat={beat} beats={beats} />
        <Column note={{ x: x0, name: "A", head: kind === "quarter" ? "filled" : kind === "half" ? "hollow" : "whole", end: x0 + length * beat }} />
      </Frame>;
    }
    case "eighths":
    case "sixteenths": {
      const count = kind === "eighths" ? 2 : 4;
      const beat = kind === "eighths" ? 64 : 120;
      const x0 = 18;
      const xs = Array.from({ length: count }, (_, index) => x0 + index * beat / count);
      const names = ["A", "B", "C", "D"];
      return <Frame width={x0 + beat + 18} title={title}>
        <Ruler x0={x0} beat={beat} beats={1} subdivide />
        {xs.map((x, index) => <Column key={x} note={{ x, name: names[index], octave: index >= 2 ? 5 : 4, end: x + beat / count }} />)}
        {beamed(xs, count === 2 ? 1 : 2)}
      </Frame>;
    }
    case "dotted": {
      const beat = 44;
      const x0 = 18;
      return <Frame width={x0 + 2 * beat + 8} title={title}>
        <Ruler x0={x0} beat={beat} beats={2} subdivide />
        <Column note={{ x: x0, name: "G", dots: 1, end: x0 + 1.5 * beat }} />
        <Column note={{ x: x0 + 1.5 * beat, name: "A", flags: 1, end: x0 + 2 * beat }} />
      </Frame>;
    }
    case "tie": {
      const beat = 40;
      const x0 = 18;
      return <Frame width={x0 + 3 * beat + 8} title={title}>
        <Ruler x0={x0} beat={beat} beats={3} />
        <Column note={{ x: x0, name: "B", octave: 3, head: "hollow", end: x0 + 2 * beat }} />
        <Column note={{ x: x0 + 2 * beat, name: "B", octave: 3, head: null, tied: true, end: x0 + 3 * beat }} />
      </Frame>;
    }
    case "triplet": {
      const beat = 96;
      const x0 = 18;
      const xs = [0, 1, 2].map((index) => x0 + index * beat / 3);
      return <Frame width={x0 + beat + 18} height={96} title={title}>
        <TupletBracket x1={xs[0]! - 10} x2={xs[2]! + 10} y={6} count={3} />
        <g transform="translate(0 14)">
          <Ruler x0={x0} beat={beat} beats={1} numbers={false} />
          {xs.map((x, index) => <Column key={x} note={{ x, name: ["E", "F♯", "G"][index], end: x + beat / 3 }} />)}
          {beamed(xs, 1)}
        </g>
      </Frame>;
    }
    case "grace": {
      const x0 = 34;
      return <Frame width={110} title={title}>
        <Ruler x0={x0} beat={60} beats={1} numbers={false} />
        <NoteLabel name="G" octave={4} x={x0 - 22} y={LETTER_Y + 2} labelStyle="grace" />
        <Notehead x={x0 - 16} y={HEAD_Y} kind="filled" scale={0.7} />
        <Stem x={x0 - 16} headY={HEAD_Y} topY={STEM_TOP + 8} scale={0.7} />
        <GraceSlash x={x0 - 16} topY={STEM_TOP + 8} />
        <Column note={{ x: x0 + 4, name: "A", end: x0 + 60 }} />
      </Frame>;
    }
    case "rest-short": {
      return <Frame width={120} height={82} title={title}>
        <RhythmLine x1={8} x2={112} y={HEAD_Y} />
        <RestSymbol x={24} y={HEAD_Y} value="quarter" />
        <RestSymbol x={60} y={HEAD_Y} value="eighth" />
        <RestSymbol x={96} y={HEAD_Y} value="sixteenth" />
      </Frame>;
    }
    case "rest-long": {
      const beat = 40;
      const x0 = 18;
      return <Frame width={x0 + 3 * beat + 8} title={title}>
        <Ruler x0={x0} beat={beat} beats={3} />
        <Column note={{ x: x0, name: "D", end: x0 + beat }} />
        <LongRest x1={x0 + beat} x2={x0 + 3 * beat - GAP} y={HEAD_Y} />
      </Frame>;
    }
    case "multi-rest":
      return <Frame width={150} height={64} title={title}>
        <text className="nt-ink" x={75} y={24} fontSize={22} fontWeight={700} textAnchor="middle">8</text>
        <MultiRestBar x1={20} x2={130} y={42} />
      </Frame>;
    case "time-signature":
      return <Frame width={36} height={52} title={title}>
        <TimeSignature x={18} y={22} beats={4} unit={4} size={20} />
      </Frame>;
    case "beats": {
      const beat = 40;
      return <Frame width={4 * beat + 30} height={82} title={title}>
        <Ruler x0={18} beat={beat} beats={4} subdivide />
      </Frame>;
    }
    case "lyric-hold": {
      const beat = 40;
      const x0 = 22;
      return <Frame width={x0 + 3 * beat + 8} height={108} title={title}>
        <Ruler x0={x0} beat={beat} beats={3} numbers={false} />
        <Column note={{ x: x0, name: "E", flags: 1, end: x0 + beat / 2 }} />
        <Column note={{ x: x0 + beat / 2, name: "D", head: "hollow", end: x0 + 2.5 * beat }} />
        <Column note={{ x: x0 + 2.5 * beat, name: "C", flags: 1, end: x0 + 3 * beat }} />
        <LyricText x={x0} y={HEAD_Y + 32} text="love" />
        <LyricExtender x1={x0 + 17} x2={x0 + beat / 2 + 7} y={HEAD_Y + 32} />
      </Frame>;
    }
    case "hyphen": {
      const beat = 44;
      const x0 = 22;
      return <Frame width={x0 + 2 * beat + 22} height={108} title={title}>
        <Ruler x0={x0} beat={beat} beats={2} numbers={false} />
        <Column note={{ x: x0, name: "C♯", end: x0 + beat }} />
        <Column note={{ x: x0 + beat, name: "B", octave: 3, end: x0 + 2 * beat }} />
        <LyricText x={x0} y={HEAD_Y + 32} text="al" />
        <LyricHyphen x={x0 + beat / 2} y={HEAD_Y + 32} />
        <LyricText x={x0 + beat} y={HEAD_Y + 32} text="ways" />
      </Frame>;
    }
    case "playhead": {
      const beat = 40;
      const x0 = 18;
      const playX = x0 + 1.4 * beat;
      return <Frame width={x0 + 3 * beat + 10} height={86} title={title}>
        <rect className="nt-now-wash" x={2} y={4} width={x0 + 3 * beat + 4} height={70} />
        <rect className="nt-now-edge" x={2} y={4} width={x0 + 3 * beat + 4} height={3} />
        <rect className="nt-current" x={x0 + beat - 15} y={LETTER_Y - 18} width={30} height={25} rx={4} />
        <Ruler x0={x0} beat={beat} beats={3} numbers={false} />
        <Column note={{ x: x0, name: "A", end: x0 + beat }} />
        <Column note={{ x: x0 + beat, name: "B", head: "hollow", end: x0 + 3 * beat }} />
        <path className="nt-playhead" d={`M ${playX} 8 V 74`} strokeWidth={2} />
      </Frame>;
    }
    case "drum-grid": {
      const beat = 40;
      const x0 = 34;
      const rows: [string, number][] = [["HH", 18], ["SN", 36], ["BD", 54]];
      return <Frame width={x0 + 4 * beat + 8} height={92} title={title}>
        {rows.map(([code, y]) => <g key={code}>
          <path className="nt-guide" d={`M ${x0 - 8} ${y} H ${x0 + 4 * beat}`} strokeWidth={1} />
          <text className="nt-muted" x={2} y={y + 4} fontSize={TYPE.drumCode} fontWeight={700}>{code}</text>
        </g>)}
        {Array.from({ length: 8 }, (_, index) => <DrumHit key={`h${index}`} x={x0 + index * beat / 2} y={18} kind="cross" />)}
        {[1, 3].map((beatIndex) => <DrumHit key={`s${beatIndex}`} x={x0 + beatIndex * beat} y={36} kind="filled" />)}
        {[0, 2, 2.5].map((beatIndex) => <DrumHit key={`b${beatIndex}`} x={x0 + beatIndex * beat} y={54} kind="filled" />)}
        <g transform={`translate(0 ${70 - HEAD_Y})`}>
          <Ruler x0={x0} beat={beat} beats={4} subdivide />
        </g>
      </Frame>;
    }
  }
}
