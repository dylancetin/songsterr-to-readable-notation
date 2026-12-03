/**
 * The letter-note score renderer.
 *
 * Layout math lives in score-layout.ts (pure, tested); glyphs in ./notation.
 * This file turns layouts into SVG, wires interaction (click / double-click /
 * shift-click / roving-tabindex keyboard navigation) and draws the playhead.
 *
 * Performance: systems are memoised and only the system(s) holding the playing
 * bar re-render when the bar changes. The note-level cursor (moving line +
 * current-note box) is driven imperatively from a requestAnimationFrame loop.
 *
 * DOM contract (see shared/playback-contract.ts): `.score-system` per line;
 * each bar / multi-bar rest is a `.score-cell` with data-first-measure /
 * data-last-measure and id `measure-N` (first segment only for split bars).
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, ReactElement, ReactNode } from "react";
import { flushSync } from "react-dom";
import { noteLabel, noteParts } from "../shared/model";
import type { AccidentalStyle, Measure, ScoreTrack } from "../shared/model";
import { MEASURE_FIRST_ATTR, MEASURE_LAST_ATTR } from "../shared/playback-contract";
import type { LoopRange, Playhead, ScorePlaybackProps } from "../shared/playback-contract";
import { splitTrackName } from "../shared/track-info";
import { useLayoutTier } from "../hooks/useLayoutTier";
import {
  AugmentationDots, Beam, ChordRepeat, DrumHit, Extender, Flags, GlyphSvg, GraceSlash, LongRest, LyricExtender, LyricHyphen, LyricText,
  MultiRestBar, NoteLabel, Notehead, RegisterMark, RehearsalMark, RestSymbol, RhythmLine, RulerTick, Stem, TempoMark, TextLabel,
  TimeSignature, TupletBracket, WholeRest, rehearsalMarkWidth, tempoMarkWidth,
} from "./notation/glyphs";
import { CAP_HEIGHT, RHYTHM, TYPE, noteLabelMetrics, stemX, textSizes, textWidth } from "./notation/metrics";
import type { TextSizes } from "./notation/metrics";
import {
  MIN_FIT_SCALE, MIN_FIT_SCALE_PRINT, SPACING, beamGroups, beatLength, isCompound, buildCells, chordBaseline, computeTrackPlan,
  contourBaseline, describeMeasure, describeMultiRest, formatBeats, headerMetrics, layoutLanes, layoutLyrics, layoutSystems,
  measureDuration, multiRestCaption, octaveGuides, positionName, registerJumps, rhythmFor, tempoMarks, tieInfo, tupletGroups, xAtTime,
} from "./score-layout";
import type {
  BarCell, Density, LaneGeometry, MultiRestCell, PlacedBeat, PlacedCell, ScoreCell, SystemGeometry, SystemLayout, TieInfo, TrackPlan,
} from "./score-layout";

export type ScoreProps = Partial<ScorePlaybackProps> & {
  track: ScoreTrack;
  transpose: number;
  accidentalStyle: AccidentalStyle;
  /** Percent; scales notation and reflows lines. In print it sets the print size. */
  zoom: number;
  /** Legacy: scroll this bar into view when it changes. Scrolling is normally owned by the follow hook. */
  focusMeasure?: number | null;
  showLyrics: boolean;
  /** Collapse runs of ≥ 2 empty bars into one multi-bar rest (default true). */
  collapseRests?: boolean;
  /** "sample": static, non-interactive, aria-hidden excerpt (empty state, previews). */
  variant?: "page" | "sample";
  /** @deprecated use `playhead` + `isPlaying`. */
  playbackMeasure?: number | null;
};

const epsilon = 0.00001;
const CAP = TYPE.letter * CAP_HEIGHT;

// ---------------------------------------------------------------------------
// Public helpers
// ---------------------------------------------------------------------------

/** Resolve any bar number (including bars inside a multi-bar rest) to its rendered element. */
export function findMeasureElement(measure: number, root: ParentNode = document): Element | null {
  const direct = root.querySelector(`.score-sheet #measure-${measure}`);
  if (direct) return direct;
  for (const element of root.querySelectorAll(`.score-sheet [${MEASURE_FIRST_ATTR}]`)) {
    const first = Number(element.getAttribute(MEASURE_FIRST_ATTR));
    const last = Number(element.getAttribute(MEASURE_LAST_ATTR));
    if (measure >= first && measure <= last) return element;
  }
  return null;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// ---------------------------------------------------------------------------
// Cell index (bar number → system/cell) for playhead and navigation
// ---------------------------------------------------------------------------

type CellEntry = { systemIndex: number; placed: PlacedCell; key: string; focusable: boolean };

function cellForPlayhead(entries: CellEntry[], playhead: Playhead): CellEntry | null {
  let match: CellEntry | null = null;
  for (const entry of entries) {
    const { cell } = entry.placed;
    if (playhead.measure < cell.first || playhead.measure > cell.last) continue;
    if (cell.kind === "bar" && cell.layout.segment.count > 1) {
      const time = playhead.fraction * measureDuration(cell.layout.measure);
      if (time >= cell.layout.window.start - epsilon) match = entry;
      continue;
    }
    return entry;
  }
  return match;
}

// ---------------------------------------------------------------------------
// Beats
// ---------------------------------------------------------------------------

type DrawContext = {
  transpose: number;
  accidentalStyle: AccidentalStyle;
  ties: TieInfo;
  density: Density;
  /** Chord lanes: ▲/▼ register markers by beat id. */
  jumps: Map<string, "up" | "down">;
  /** Helper text sizes for the system being drawn (set per system). */
  text: TextSizes;
};

function noteNameParts(midi: number, context: DrawContext) {
  return noteParts(midi + context.transpose, context.accidentalStyle);
}

function letterBaseline(lane: LaneGeometry, placed: PlacedBeat, noteIndex: number, midi: number, context: DrawContext) {
  if (lane.kind === "contour") return contourBaseline(lane, midi + context.transpose) + (placed.beat.grace ? -2 : 0);
  return chordBaseline(lane, placed.notes.length, noteIndex, placed.beat.grace);
}

function BeatView({ placed, lane, layout, cellWidth, beamed, context }: {
  placed: PlacedBeat; lane: LaneGeometry; layout: BarCell["layout"]; cellWidth: number; beamed: boolean; context: DrawContext;
}) {
  const { beat, x, notes } = placed;
  const headY = lane.headY;
  const end = beat.start + beat.duration;
  const endX = end > layout.window.end + epsilon ? cellWidth
    : end >= layout.window.end - epsilon && context.ties.tiesForward.has(beat.id) ? cellWidth
      : xAtTime(layout, end) - 5;
  if (beat.kind === "rest") {
    if (beat.grace) return null;
    const rhythm = rhythmFor(beat.denominator);
    if (rhythm.kind !== "stem") return <g className="score-beat" data-beat={beat.id}>
      <LongRest x1={x - 4} x2={endX} y={headY} labelSize={context.text.caption} />
    </g>;
    const value = rhythm.flags === 0 ? "quarter" : rhythm.flags === 1 ? "eighth" : rhythm.flags === 2 ? "sixteenth" : "thirtysecond";
    return <g className="score-beat" data-beat={beat.id}>
      <RestSymbol x={x} y={value === "quarter" ? headY - 8 : headY - 2} value={value} />
      {beat.dots > 0 && <AugmentationDots x={x - 2} y={headY - 4} count={beat.dots} />}
    </g>;
  }
  const continuation = context.ties.continuation.has(beat.id);
  const grace = beat.grace;
  const rhythm = rhythmFor(beat.denominator);
  const repeat = placed.repeat && lane.kind === "chord" && !grace;
  const letters = repeat ? [] : notes.map((note, index) => {
    const y = letterBaseline(lane, placed, index, note.midi, context);
    if (note.kind === "percussion") return { key: `${note.midi}-${index}`, y, node: <TextLabel text={note.label} x={x} y={y} /> };
    const { name, octave } = noteNameParts(note.midi, context);
    const tied = context.ties.tiedTo.has(`${beat.id}:${index}`);
    return {
      key: `${note.midi}-${index}`, y,
      node: <NoteLabel name={name} octave={octave} x={x} y={y} labelStyle={grace ? "grace" : tied ? "tied" : "normal"} />,
    };
  });
  // A repeated chord shows a simile mark centred on its stack (the letters are the same as before).
  const stackTop = chordBaseline(lane, notes.length, 0) - CAP;
  const stackBottom = chordBaseline(lane, notes.length, notes.length - 1);
  const topLetter = repeat ? stackTop + CAP : Math.min(...letters.map((item) => item.y));
  const bottomLetter = repeat ? stackBottom : Math.max(...letters.map((item) => item.y));
  const boxWidth = repeat ? 24 : placed.labelWidth + 10;
  const jump = !grace && !repeat ? context.jumps.get(beat.id) : undefined;
  const headScale = grace ? 0.7 : 1;
  const headKind = rhythm.kind === "whole" ? "whole" : rhythm.kind === "half" ? "hollow" : "filled";
  const stemTop = grace ? lane.beamY + 9 : lane.beamY;
  const extenderStart = continuation
    ? (Math.abs(beat.start - layout.window.start) < epsilon ? 0 : x - 5)
    : x + RHYTHM.headRx + 2 + (beat.dots ? 12 + beat.dots * 6 : 0);
  return <g className="score-beat" data-beat={beat.id}>
    {!grace && <rect className="score-current-box" x={x - boxWidth / 2} y={topLetter - CAP - 5} width={boxWidth}
      height={bottomLetter - topLetter + CAP + 11} rx={4} />}
    {letters.map((item) => <g key={item.key}>{item.node}</g>)}
    {repeat && <ChordRepeat x={x} y={(stackTop + stackBottom) / 2} size={1.2} />}
    {jump && <RegisterMark x={x - placed.labelWidth / 2 - 2} y={bottomLetter - CAP / 2} direction={jump} />}
    {!continuation && <>
      <Notehead x={x} y={headY} kind={grace ? "filled" : headKind} scale={headScale} />
      {(grace || headKind !== "whole") && <Stem x={x} headY={headY} topY={stemTop} scale={headScale} />}
      {grace && <GraceSlash x={x} topY={stemTop} />}
      {!grace && rhythm.kind === "stem" && rhythm.flags > 0 && !beamed && <Flags x={x} topY={stemTop} count={rhythm.flags} />}
      {beat.dots > 0 && !grace && <AugmentationDots x={x} y={headY} count={beat.dots} />}
    </>}
    {!grace && <Extender x1={extenderStart} x2={endX} y={headY} />}
  </g>;
}

function BeamsView({ groups, lane }: { groups: PlacedBeat[][]; lane: LaneGeometry }) {
  const flagsOf = (placed: PlacedBeat | undefined) => {
    if (!placed) return 0;
    const rhythm = rhythmFor(placed.beat.denominator);
    return rhythm.kind === "stem" ? rhythm.flags : 0;
  };
  return <g className="score-beams">
    {groups.map((group) => {
      const levels = Math.max(...group.map(flagsOf));
      return Array.from({ length: levels }, (_, level) => group.map((placed, index) => {
        if (flagsOf(placed) <= level) return null;
        const next = group[index + 1];
        const previous = group[index - 1];
        const x = stemX(placed.x);
        if (previous && flagsOf(previous) > level) return null;
        let end = index;
        while (group[end + 1] && flagsOf(group[end + 1]) > level) end++;
        let x2: number;
        if (end > index) x2 = stemX(group[end]!.x);
        else if (next) x2 = x + Math.min(10, (next.x - placed.x) / 2);
        else if (previous) return <Beam key={`${placed.beat.id}-${level}`} x1={x - Math.min(10, (placed.x - previous.x) / 2)} x2={x}
          topY={lane.beamY} level={level} />;
        else return null;
        return <Beam key={`${placed.beat.id}-${level}`} x1={x} x2={x2} topY={lane.beamY} level={level} />;
      }));
    })}
  </g>;
}

function TupletsView({ beats, lane, size }: { beats: PlacedBeat[]; lane: LaneGeometry; size: number }) {
  if (lane.tupletY === null) return null;
  return <g className="score-tuplets">
    {tupletGroups(beats).map((group) => {
      const first = group.beats[0];
      const last = group.beats[group.beats.length - 1];
      if (!first || !last) return null;
      return <TupletBracket key={first.beat.id} x1={first.x - 10} x2={last.x + 10} y={lane.tupletY!} count={group.count} size={size} />;
    })}
  </g>;
}

// ---------------------------------------------------------------------------
// Lanes inside a bar
// ---------------------------------------------------------------------------

function Ruler({ layout, lane, labelSize, showNumbers = true }: { layout: BarCell["layout"]; lane: LaneGeometry; labelSize: number; showNumbers?: boolean }) {
  const length = beatLength(layout.measure);
  const beats = layout.voices.flatMap((voice) => voice.beats);
  const hasShort = beats.some(({ beat }) => !beat.grace && beat.duration < length - epsilon);
  const parts = hasShort ? (isCompound(layout.measure) ? 3 : 2) : 1;
  return <g className="score-ruler">
    <RhythmLine x1={Math.max(2, layout.contentStart - 8)} x2={layout.contentEnd} y={lane.headY} />
    {layout.slots.map((slot) => {
      const index = Math.round(slot.start / length);
      return <g key={slot.start}>
        <RulerTick x={slot.x} y={lane.headY} major label={showNumbers ? String(index + 1) : undefined} labelSize={labelSize} />
        {Array.from({ length: parts - 1 }, (_, part) => {
          const time = slot.start + slot.duration * (part + 1) / parts;
          if (time > slot.start + slot.duration - epsilon) return null;
          return <RulerTick key={part} x={xAtTime(layout, time)} y={lane.headY} major={false} />;
        })}
      </g>;
    })}
  </g>;
}

function PitchedLane({ layout, lane, voiceIndex, cellWidth, context }: {
  layout: BarCell["layout"]; lane: LaneGeometry; voiceIndex: number; cellWidth: number; context: DrawContext;
}) {
  const voice = layout.voices[voiceIndex];
  const sounding = voice?.beats ?? [];
  const beamable = sounding.filter((placed) => !context.ties.continuation.has(placed.beat.id));
  const groups = beamGroups(beamable, layout.measure);
  const beamed = new Set(groups.flatMap((group) => group.map((placed) => placed.beat.id)));
  const carry = layout.carryIn.filter((placed) => placed.voiceIndex === voiceIndex);
  return <g className="score-lane">
    <Ruler layout={layout} lane={lane} labelSize={context.text.beatNumber} />
    {carry.map((placed) => {
      const end = placed.beat.start + placed.beat.duration;
      return <Extender key={`carry-${placed.beat.id}`} x1={0} x2={end > layout.window.end + epsilon ? cellWidth : xAtTime(layout, end) - 5} y={lane.headY} />;
    })}
    {voice && !voice.fullRest && <>
      <TupletsView beats={sounding} lane={lane} size={context.text.tuplet} />
      {sounding.map((placed) => <BeatView key={placed.beat.id} placed={placed} lane={lane} layout={layout} cellWidth={cellWidth}
        beamed={beamed.has(placed.beat.id)} context={context} />)}
      <BeamsView groups={groups} lane={lane} />
    </>}
  </g>;
}

function DrumLane({ layout, lane, context }: { layout: BarCell["layout"]; lane: LaneGeometry; context: DrawContext }) {
  const beats = layout.voices.flatMap((voice) => voice.beats);
  const rowOf = new Map(lane.drumRows.map((row) => [row.midi, row]));
  return <g className="score-lane score-drums">
    {lane.drumRows.map((row) => <path key={row.midi} className="nt-guide" d={`M ${Math.max(2, layout.contentStart - 8)} ${row.y} H ${layout.contentEnd}`} strokeWidth={1} />)}
    <Ruler layout={layout} lane={lane} labelSize={context.text.beatNumber} />
    {beats.map((placed) => placed.beat.kind === "notes" && <g key={placed.beat.id} className="score-beat" data-beat={placed.beat.id}>
      <rect className="score-current-box" x={placed.x - 8} y={lane.pitchTop} width={16} height={lane.pitchBottom - lane.pitchTop} rx={4} />
      {placed.beat.notes.map((note) => {
        const row = rowOf.get(note.midi);
        return row ? <DrumHit key={note.midi} x={placed.x} y={row.y} kind={row.kind} /> : null;
      })}
    </g>)}
  </g>;
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

type CellState = {
  active: boolean;
  playing: boolean;
  inLoop: boolean;
  /** The loop starts / ends in this cell (draws the bracket's hooks and the "Loop" caption). */
  loopStart: boolean;
  loopEnd: boolean;
  activeMeasure: number | null;
};

function CellHeaderView({ placed, geometry, active, label, loopLabel, context }: {
  placed: PlacedCell; geometry: SystemGeometry; active: boolean; label: string; loopLabel: boolean; context: DrawContext;
}) {
  const { cell, width } = placed;
  const { text } = context;
  const header = headerMetrics(geometry.hasHeaderText, text.scale);
  const items: ReactElement[] = [];
  let cursor = 4;
  if (cell.header.marker) {
    items.push(<RehearsalMark key="marker" x={cursor} y={header.markBaseline} text={cell.header.marker} size={text.marker} />);
    cursor += rehearsalMarkWidth(cell.header.marker, text.marker) + 10;
  }
  if (cell.header.tempo) {
    items.push(<TempoMark key="tempo" x={cursor} y={header.markBaseline} bpm={cell.header.tempo} size={text.expression} />);
    cursor += tempoMarkWidth(cell.header.tempo, text.expression) + 12;
  }
  if (cell.header.feel) {
    items.push(<text key="feel" className="nt-muted nt-caption-italic score-expression" x={cursor} y={header.markBaseline}
      fontSize={text.expression}>{cell.header.feel}</text>);
  }
  const contentStart = cell.kind === "bar" ? cell.layout.contentStart : cell.contentStart;
  const numberWidth = textWidth(label, text.barNumber, active ? "manrope-700" : "manrope-600");
  return <g className="score-cell-header">
    <text className={`score-bar-number${active ? " is-active" : ""}`} x={4} y={header.numberBaseline} fontSize={text.barNumber}
      fontWeight={active ? 800 : 600}>{label}</text>
    {loopLabel && <text className="score-loop-label" x={4 + numberWidth + 8} y={header.numberBaseline} fontSize={text.caption}
      fontWeight={700}>Loop</text>}
    {items}
    {cell.header.endings.length > 0 && <>
      <path className="nt-stroke" d={`M ${contentStart - 4} ${geometry.barTop - 2} V ${geometry.headerHeight - 18} H ${width - 10}`} fill="none" strokeWidth={1} />
      <text className="nt-ink" x={contentStart + 2} y={header.numberBaseline} fontSize={text.caption} fontWeight={700}>{cell.header.endings.join(", ")}.</text>
    </>}
    {cell.header.repeatCount > 0 && <text className="nt-ink" x={width - 6} y={header.numberBaseline} textAnchor="end"
      fontSize={text.caption} fontWeight={700}>×{cell.header.repeatCount}</text>}
  </g>;
}

function Barlines({ placed, geometry, final }: { placed: PlacedCell; geometry: SystemGeometry; final: boolean }) {
  const { cell, width } = placed;
  const top = geometry.barTop;
  const bottom = geometry.barBottom;
  const layout = cell.kind === "bar" ? cell.layout : null;
  const continues = layout !== null && layout.segment.index < layout.segment.count - 1;
  const repeatEnd = cell.header.repeatCount > 0 && !continues;
  const repeatStart = layout?.measure.repeatStart && layout.segment.index === 0;
  const dotsY = (lane: LaneGeometry) => [lane.headY - 22, lane.headY - 10];
  return <g className="score-barlines">
    {continues
      ? <path className="nt-barline" d={`M ${width - 0.6} ${top} V ${bottom}`} strokeWidth={1.25} strokeDasharray="4 3" />
      : final || repeatEnd
        ? <>
          <path className="nt-stroke" d={`M ${width - 7} ${top} V ${bottom}`} strokeWidth={1.25} />
          <path className="nt-stroke" d={`M ${width - 2} ${top} V ${bottom}`} strokeWidth={4} />
        </>
        : <path className="nt-barline" d={`M ${width - 0.6} ${top} V ${bottom}`} strokeWidth={1.25} />}
    {repeatEnd && geometry.lanes.map((lane) => dotsY(lane).map((y) => <circle key={`${lane.voiceIndex}-${y}`} className="nt-ink" cx={width - 13} cy={y} r={2.2} />))}
    {repeatStart && <>
      <path className="nt-stroke" d={`M 2 ${top} V ${bottom}`} strokeWidth={4} />
      <path className="nt-stroke" d={`M 7 ${top} V ${bottom}`} strokeWidth={1.25} />
      {geometry.lanes.map((lane) => dotsY(lane).map((y) => <circle key={`${lane.voiceIndex}-${y}`} className="nt-ink" cx={13} cy={y} r={2.2} />))}
    </>}
  </g>;
}

function BarCellView({ placed, geometry, plan, context, state, final, description, focusable, tabbable, interactive }: {
  placed: PlacedCell & { cell: BarCell }; geometry: SystemGeometry; plan: TrackPlan; context: DrawContext; state: CellState;
  final: boolean; description: string; focusable: boolean; tabbable: boolean; interactive: boolean;
}) {
  const { cell, width } = placed;
  const { layout } = cell;
  const sp = SPACING[context.density];
  const firstLane = geometry.lanes[0]!;
  const label = layout.segment.index > 0 ? `(${cell.first})` : String(cell.first);
  const meterX = (layout.measure.repeatStart ? sp.repeat : 0) + sp.meter / 2 + 1;
  const center = (layout.contentStart + layout.contentEnd) / 2;
  return <CellFrame placed={placed} geometry={geometry} state={state} description={description} focusable={focusable}
    tabbable={tabbable} interactive={interactive} segmentIndex={layout.segment.index}>
    <CellHeaderView placed={placed} geometry={geometry} active={state.active} label={label}
      loopLabel={state.loopStart && layout.segment.index === 0} context={context} />
    <Barlines placed={placed} geometry={geometry} final={final} />
    {layout.showMeter && geometry.lanes.map((lane) => <TimeSignature key={lane.voiceIndex} x={meterX}
      y={lane.kind === "drums" ? (lane.pitchTop + lane.pitchBottom) / 2 - 2 : (lane.beamY + lane.headY) / 2 - 4}
      beats={layout.measure.timeSignature.beats} unit={layout.measure.timeSignature.unit} />)}
    {layout.fullRest ? <g className="score-full-rest">
      <WholeRest x={center} y={firstLane.headY - 8} />
      <text className="nt-muted score-caption" x={center} y={firstLane.numbersY} fontSize={context.text.caption} fontWeight={600} textAnchor="middle">
        Rest · {formatBeats(measureDuration(layout.measure) / beatLength(layout.measure))}
      </text>
    </g> : geometry.lanes.map((lane) => lane.kind === "drums"
      ? <DrumLane key="drums" layout={layout} lane={lane} context={context} />
      : <PitchedLane key={lane.voiceIndex} layout={layout} lane={lane} voiceIndex={lane.voiceIndex} cellWidth={width} context={context} />)}
  </CellFrame>;
}

function MultiRestView({ placed, geometry, context, state, description, tabbable, interactive }: {
  placed: PlacedCell & { cell: MultiRestCell }; geometry: SystemGeometry; context: DrawContext; state: CellState;
  description: string; tabbable: boolean; interactive: boolean;
}) {
  const { cell } = placed;
  const sp = SPACING[context.density];
  const lane = geometry.lanes[0]!;
  const count = cell.measures.length;
  const x1 = cell.contentStart + 4;
  const x2 = Math.max(x1 + 40, cell.contentEnd - 4);
  const center = (x1 + x2) / 2;
  const barY = lane.headY - 12;
  const first = cell.measures[0]!;
  return <CellFrame placed={placed} geometry={geometry} state={state} description={description} focusable tabbable={tabbable}
    interactive={interactive} segmentIndex={0} multiRest>
    <CellHeaderView placed={placed} geometry={geometry} active={state.active} label={`${cell.first}–${cell.last}`}
      loopLabel={state.loopStart} context={context} />
    <Barlines placed={placed} geometry={geometry} final={false} />
    {cell.showMeter && <TimeSignature x={sp.meter / 2 + 1} y={(lane.beamY + lane.headY) / 2 - 4}
      beats={first.timeSignature.beats} unit={first.timeSignature.unit} />}
    <text className="nt-ink score-multirest-count" x={center} y={barY - 15} fontSize={22} fontWeight={800} textAnchor="middle">{count}</text>
    <MultiRestBar x1={x1} x2={x2} y={barY} />
    {/* Idle caption; while the playhead is inside, the live caption (filled by the cursor loop) replaces it. */}
    {!state.active && <text className="nt-muted score-caption" x={center} y={lane.numbersY} fontSize={context.text.caption} fontWeight={600}
      textAnchor="middle">{count} bars rest</text>}
    {state.active && <text className="nt-ink score-caption score-mr-live" x={center} y={lane.numbersY} fontSize={context.text.caption}
      fontWeight={700} textAnchor="middle" data-width={Math.round(x2 - x1 + 16)} data-size={context.text.caption} />}
  </CellFrame>;
}

function CellFrame({ placed, geometry, state, description, focusable, tabbable, interactive, segmentIndex, multiRest = false, children }: {
  placed: PlacedCell; geometry: SystemGeometry; state: CellState; description: string; focusable: boolean; tabbable: boolean;
  interactive: boolean; segmentIndex: number; multiRest?: boolean; children: ReactNode;
}) {
  const { cell, width } = placed;
  const washTop = geometry.barTop;
  const washBottom = geometry.lanes[geometry.lanes.length - 1]!.bottom;
  const contract = interactive ? {
    [MEASURE_FIRST_ATTR]: cell.first,
    [MEASURE_LAST_ATTR]: cell.last,
    id: segmentIndex === 0 ? `measure-${cell.first}` : undefined,
  } : {};
  const accessible = interactive && focusable;
  return <g className={`score-cell${multiRest ? " score-cell-multirest" : ""}`} transform={`translate(${placed.x} 0)`}
    data-cell-key={cell.key} data-active={state.active || undefined} data-playing={(state.active && state.playing) || undefined}
    data-in-loop={state.inLoop || undefined}
    {...contract}
    role={accessible ? "button" : undefined}
    tabIndex={accessible ? (tabbable ? 0 : -1) : undefined}
    aria-label={accessible ? description : undefined}
    aria-current={accessible && state.active ? "true" : undefined}
    aria-hidden={interactive && !focusable ? true : undefined}>
    {interactive && <rect className="score-hit" x={0} y={0} width={width} height={geometry.height} />}
    {state.inLoop && <rect className="score-loop" x={0} y={washTop - 8} width={width} height={washBottom - washTop + 8} />}
    {state.active && state.playing && !multiRest && <rect className="score-wash" x={0} y={washTop} width={width - 1} height={washBottom - washTop} />}
    {multiRest && <rect className="score-mr-progress" x={0} y={washTop} width={0} height={washBottom - washTop} />}
    {state.active && <rect className="score-edge" x={0} y={washTop - 3} width={width - 1} height={3} />}
    {state.inLoop && <path className="score-loop-bracket"
      d={`M ${state.loopStart ? 2 : 0} ${state.loopStart ? washTop + 1 : washTop - 5} ${state.loopStart ? `V ${washTop - 5}` : ""} H ${state.loopEnd ? width - 3 : width} ${state.loopEnd ? `V ${washTop + 1}` : ""}`}
      strokeWidth={2} fill="none" strokeLinecap="square" />}
    {interactive && <rect className="score-focus-ring" x={1.5} y={washTop - 6} width={width - 4} height={washBottom - washTop + 9} rx={5} />}
    <g aria-hidden="true">{children}</g>
  </g>;
}

// ---------------------------------------------------------------------------
// Systems
// ---------------------------------------------------------------------------

type SystemViewProps = {
  system: SystemLayout;
  geometry: SystemGeometry;
  systemIndex: number;
  isLast: boolean;
  plan: TrackPlan;
  context: DrawContext;
  showLyrics: boolean;
  scale: number;
  printing: boolean;
  interactive: boolean;
  descriptions: Map<string, string>;
  /** Only set for the system holding the playhead. */
  activeKey: string | null;
  activeMeasure: number | null;
  isPlaying: boolean;
  loop: LoopRange | null;
  /** Only set for the system holding the roving tab stop. */
  tabKey: string | null;
  /** Layout width used for print; systems print at width / printWidth of the page. */
  printWidth: number;
  registerSystem: (index: number, element: SVGSVGElement | null) => void;
};

function cellInLoop(cell: ScoreCell, loop: LoopRange | null) {
  return loop !== null && cell.last >= loop.start && cell.first <= loop.end;
}

function loopEdges(cell: ScoreCell, loop: LoopRange | null) {
  if (!loop || !cellInLoop(cell, loop)) return { loopStart: false, loopEnd: false };
  const segment = cell.kind === "bar" ? cell.layout.segment : { index: 0, count: 1 };
  return {
    loopStart: loop.start >= cell.first && loop.start <= cell.last && segment.index === 0,
    loopEnd: loop.end >= cell.first && loop.end <= cell.last && segment.index === segment.count - 1,
  };
}

/** Rendered px per SVG unit of a system: note size × the line's fit scale. */
function systemRenderScale(system: SystemLayout, scale: number) {
  return scale * system.fitScale;
}

function systemLabel(first: number, last: number) {
  return first === last ? `Bar ${first}` : `Bars ${first} to ${last}`;
}

const SystemView = memo(function SystemView(props: SystemViewProps) {
  const { system, geometry, systemIndex, isLast, plan, showLyrics, scale, printing, interactive, descriptions } = props;
  const first = system.cells[0]?.cell;
  const last = system.cells[system.cells.length - 1]?.cell;
  const lastLane = geometry.lanes[geometry.lanes.length - 1]!;
  const renderScale = systemRenderScale(system, scale);
  const height = geometry.height;
  const context = useMemo<DrawContext>(() => ({ ...props.context, text: textSizes(renderScale, printing ? 0.85 : 1) }),
    [props.context, renderScale, printing]);
  const guides = useMemo(() => geometry.lanes.map((lane) => ({ lane, guides: octaveGuides(system, lane, props.context) })),
    [geometry, system, props.context]);
  const lyricLayouts = useMemo(() => showLyrics ? geometry.lanes.filter((lane) => lane.lyricY !== null)
    .map((lane) => ({ lane, lyrics: layoutLyrics(system, lane.voiceIndex) })) : [], [geometry, system, showLyrics]);
  const svgRef = useCallback((element: SVGSVGElement | null) => props.registerSystem(systemIndex, element), [props.registerSystem, systemIndex]);
  return <div className="score-system" data-system={systemIndex}
    style={printing ? undefined : { containIntrinsicSize: `auto ${Math.ceil(height * renderScale)}px` }}>
    {interactive && system.sections.map((section) => <h3 key={section.first} className="sr-only">{section.name}, bar {section.first}</h3>)}
    <svg ref={svgRef} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${Math.ceil(system.width)} ${Math.ceil(height)}`}
      width={printing ? `${Math.min(100, system.width / props.printWidth * 100).toFixed(3)}%` : Math.ceil(system.width * renderScale)}
      height={printing ? undefined : Math.ceil(height * renderScale)}
      role={interactive ? "group" : undefined} aria-hidden={interactive ? undefined : true}
      aria-label={interactive ? systemLabel(first?.first ?? 1, last?.last ?? 1) : undefined}
      className="score-system-svg">
      {/* Gutter: octave guides, voice numbers, drum codes. */}
      <g className="score-gutter" aria-hidden="true">
        {guides.map(({ lane, guides: laneGuides }) => laneGuides.map((guide) => {
          const labelY = guide.y + context.text.gutter * 0.36;
          const labelWidth = textWidth(`C${guide.octave}`, context.text.gutter);
          return <g key={`${lane.voiceIndex}-${guide.octave}`} className="score-octave">
            <path className="nt-guide score-octave-guide" strokeWidth={1} strokeDasharray="2 4"
              d={guide.segments.map(([from, to]) => `M ${from.toFixed(1)} ${guide.y.toFixed(2)} H ${to.toFixed(1)}`).join(" ")} />
            {/* "C4 ↑": this line is where octave 4 begins; letters above it are C4 or higher. */}
            <text className="nt-muted score-octave-label" x={1} y={labelY} fontSize={context.text.gutter} fontWeight={700}>C{guide.octave}</text>
            <path className="nt-muted" d={`M ${2 + labelWidth} ${guide.y + 2.5} l 2.8 -5.5 l 2.8 5.5 Z`} />
          </g>;
        }))}
        {geometry.lanes.map((lane) => lane.kind === "drums" ? lane.drumRows.map((row) => <text key={row.midi} className="nt-muted" x={1}
          y={row.y + context.text.drumCode * 0.36} fontSize={context.text.drumCode} fontWeight={700}>{row.code}</text>) : null)}
        {geometry.lanes.length > 1 && geometry.lanes.map((lane) => <text key={`v${lane.voiceIndex}`} className="nt-muted"
          x={system.gutter - 4} y={lane.headY + 4} fontSize={context.text.gutter} fontWeight={700} textAnchor="end">{lane.voiceIndex + 1}</text>)}
        <path className="nt-barline" d={`M ${system.gutter + 0.6} ${geometry.barTop} V ${geometry.barBottom}`} strokeWidth={1.25} />
      </g>
      {system.cells.map((placed, cellIndex) => {
        const { cell } = placed;
        const active = props.activeKey === cell.key;
        const state: CellState = {
          active, playing: props.isPlaying, inLoop: cellInLoop(cell, props.loop), ...loopEdges(cell, props.loop),
          activeMeasure: active ? props.activeMeasure : null,
        };
        const description = descriptions.get(cell.key) ?? "";
        const tabbable = props.tabKey === cell.key;
        if (cell.kind === "multirest") {
          return <MultiRestView key={cell.key} placed={{ ...placed, cell }} geometry={geometry} context={context} state={state}
            description={description} tabbable={tabbable} interactive={interactive} />;
        }
        return <BarCellView key={cell.key} placed={{ ...placed, cell }} geometry={geometry} plan={plan} context={context} state={state}
          final={isLast && cellIndex === system.cells.length - 1} description={description}
          focusable={cell.layout.segment.index === 0} tabbable={tabbable} interactive={interactive} />;
      })}
      {lyricLayouts.map(({ lane, lyrics }) => <g key={lane.voiceIndex} className="score-lyrics" aria-hidden="true">
        {lyrics.extenders.map((line, index) => <LyricExtender key={`e${index}`} x1={line.x1} x2={line.x2} y={lane.lyricY! + 1} />)}
        {lyrics.hyphens.map((hyphen, index) => <LyricHyphen key={`h${index}`} x={hyphen.x} y={lane.lyricY!} />)}
        {lyrics.syllables.map((syllable) => <g key={syllable.beatId} className="score-syllable" data-lyric-beat={syllable.beatId}>
          <LyricText x={syllable.x} y={lane.lyricY!} text={syllable.text} />
        </g>)}
      </g>)}
      {interactive && <path className="score-playhead nt-playhead" d={`M 0 ${geometry.barTop - 3} V ${lastLane.headY + 8}`} strokeWidth={2}
        visibility="hidden" aria-hidden="true" />}
    </svg>
  </div>;
});

// ---------------------------------------------------------------------------
// Score
// ---------------------------------------------------------------------------

function DrumLegend({ plan }: { plan: TrackPlan }) {
  if (!plan.percussion || plan.drumRows.length === 0) return null;
  return <ul className="score-drum-legend" aria-label="Drum key">
    {plan.drumRows.map((row) => <li key={row.midi}>
      <GlyphSvg width={14} height={14} viewBox="-7 -7 14 14"><DrumHit x={0} y={0} kind={row.kind} /></GlyphSvg>
      <strong>{row.code}</strong> {row.name}
    </li>)}
  </ul>;
}

/** "E4 on 3": the first note of a bar, for the multi-rest "get ready" caption. */
function firstNoteText(measure: Measure, transpose: number, accidentalStyle: AccidentalStyle, plan: TrackPlan): string | null {
  let first: { start: number; label: string } | null = null;
  for (const voice of measure.voices) for (const beat of voice.beats) {
    if (beat.kind !== "notes" || beat.grace || beat.notes.length === 0) continue;
    if (first && first.start <= beat.start) continue;
    const top = [...beat.notes].sort((a, b) => b.midi - a.midi)[0]!;
    const row = plan.percussion ? plan.drumRows.find((candidate) => candidate.midi === top.midi) : undefined;
    const label = row ? row.code
      : top.kind === "pitch" ? noteLabel(top.midi + transpose, accidentalStyle).replace("♯", "#").replace("♭", "b") : top.label;
    first = { start: beat.start, label };
  }
  return first ? `${first.label} on ${positionName(first.start, measure)}` : null;
}

function usePrinting() {
  const [printing, setPrinting] = useState(() => typeof window !== "undefined" && window.matchMedia("print").matches);
  const printingRef = useRef(printing);
  useEffect(() => {
    const media = window.matchMedia("print");
    const changeMode = (print: boolean) => {
      if (printingRef.current === print) return;
      printingRef.current = print;
      flushSync(() => setPrinting(print));
    };
    const beforePrint = () => changeMode(true);
    const afterPrint = () => changeMode(false);
    const mediaChanged = (event: MediaQueryListEvent) => changeMode(event.matches);
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    media.addEventListener("change", mediaChanged);
    changeMode(media.matches);
    return () => {
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
      media.removeEventListener("change", mediaChanged);
    };
  }, []);
  return { printing, printingRef };
}

export function Score(props: ScoreProps) {
  const {
    track, transpose, accidentalStyle, zoom, focusMeasure = null, showLyrics, collapseRests = true, variant = "page",
    loop = null, onSelectMeasure, getLivePlayhead,
  } = props;
  const interactive = variant === "page";
  const playhead: Playhead | null = props.playhead !== undefined ? props.playhead
    : props.playbackMeasure ? { measure: props.playbackMeasure, fraction: 0 } : null;
  const isPlaying = props.isPlaying ?? (props.playhead === undefined && props.playbackMeasure != null);

  const sheetRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const { printing, printingRef } = usePrinting();
  const tier = useLayoutTier();
  const zoomFactor = Number.isFinite(zoom) && zoom > 0 ? zoom / 100 : 1;
  // Rendered px per SVG unit. (In print the page width sets the size; zoom sets the print size.)
  const scale = zoomFactor;

  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const update = () => {
      if (!printingRef.current) setWidth(sheet.clientWidth || 1000);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(sheet);
    return () => observer.disconnect();
  }, [printingRef]);

  const availableWidth = printing ? 720 / zoomFactor : (width || 1000) / scale;
  // Tighter horizontal spacing and vertical geometry on phones (portrait and landscape), whenever
  // a line is narrower than ~720 units (tablet portrait, large note sizes) and on paper, where the
  // letters keep their size but the page count roughly halves (RS7, RV3).
  const density: Density = printing || tier === "compact" || availableWidth < 720 ? "compact" : "regular";
  const minFitScale = printing ? MIN_FIT_SCALE_PRINT : MIN_FIT_SCALE;
  const plan = useMemo(() => computeTrackPlan(track, transpose), [track, transpose]);
  // The gutter grows with its labels when the score is drawn small.
  const gutter = Math.ceil(plan.gutter * textSizes(scale * minFitScale).scale);
  const ties = useMemo(() => tieInfo(track), [track]);
  const jumps = useMemo(() => registerJumps(track, plan), [track, plan]);
  const tempos = useMemo(() => tempoMarks(track), [track]);
  const cells = useMemo(() => buildCells({
    track, transpose, accidentalStyle, showLyrics, density, collapseRests: collapseRests && variant === "page",
  }), [track, transpose, accidentalStyle, showLyrics, density, collapseRests, variant]);
  const systems = useMemo(() => layoutSystems({
    cells, availableWidth, maxMeasures: printing ? 3 : 4, gutter, density, minFitScale,
  }), [cells, availableWidth, printing, gutter, density, minFitScale]);
  const geometries = useMemo(() => systems.map((system) => layoutLanes({
    system, plan, showLyrics, density, accidentalStyle,
    textScale: textSizes(systemRenderScale(system, scale), printing ? 0.85 : 1).scale,
  })), [systems, plan, showLyrics, density, accidentalStyle, scale, printing]);
  const context = useMemo<DrawContext>(() => ({ transpose, accidentalStyle, ties, density, jumps, text: textSizes(1) }),
    [transpose, accidentalStyle, ties, density, jumps]);
  const descriptions = useMemo(() => {
    const map = new Map<string, string>();
    if (!interactive) return map;
    const byNumber = new Map(track.measures.map((measure, index) => [measure.number, index]));
    for (const cell of cells) {
      if (cell.kind === "multirest") { map.set(cell.key, describeMultiRest(cell.measures)); continue; }
      const index = byNumber.get(cell.first) ?? 0;
      const measure = track.measures[index]!;
      const text = describeMeasure(measure, {
        previous: track.measures[index - 1], transpose, accidentalStyle, showLyrics, ties,
        percussion: plan.percussion, drumRows: plan.drumRows, tempo: tempos.get(measure.index) ?? null,
      });
      map.set(cell.key, text);
    }
    // Split bars share the description of their first segment.
    for (const system of systems) for (const { cell } of system.cells) {
      if (!map.has(cell.key)) map.set(cell.key, map.get(`m${cell.first}`) ?? `Bar ${cell.first}`);
    }
    return map;
  }, [cells, systems, track, transpose, accidentalStyle, showLyrics, ties, plan, interactive, tempos]);

  const entries = useMemo(() => systems.flatMap((system, systemIndex) => system.cells.map((placed): CellEntry => ({
    systemIndex, placed, key: placed.cell.key,
    focusable: placed.cell.kind === "multirest" || placed.cell.layout.segment.index === 0,
  }))), [systems]);

  const activeEntry = playhead && interactive && !printing ? cellForPlayhead(entries, playhead) : null;
  const activeKey = activeEntry?.key ?? null;

  // Roving tab stop.
  const [userTabKey, setUserTabKey] = useState<string | null>(null);
  const focusables = useMemo(() => entries.filter((entry) => entry.focusable), [entries]);
  const tabKey = (userTabKey && entries.some((entry) => entry.key === userTabKey) ? userTabKey : null)
    ?? (activeEntry?.focusable ? activeKey : null) ?? focusables[0]?.key ?? null;
  const tabSystem = entries.find((entry) => entry.key === tabKey)?.systemIndex ?? -1;
  useEffect(() => {
    // When the playhead moves and focus is outside the score, the tab stop follows the playhead.
    if (!sheetRef.current?.contains(document.activeElement)) setUserTabKey(null);
  }, [activeKey]);

  // Systems registry for the imperative cursor.
  const systemElements = useRef(new Map<number, SVGSVGElement>());
  const registerSystem = useCallback((index: number, element: SVGSVGElement | null) => {
    if (element) systemElements.current.set(index, element);
    else systemElements.current.delete(index);
  }, []);

  // ---- Note-level cursor (imperative) ----
  const cursorState = useRef<{ line: Element | null; current: Element[]; progress: Element | null }>({ line: null, current: [], progress: null });
  const livePlayhead = useRef<{ playhead: Playhead | null; at: number }>({ playhead, at: 0 });
  livePlayhead.current = { playhead, at: typeof performance !== "undefined" ? performance.now() : 0 };
  const getLive = useRef(getLivePlayhead);
  getLive.current = getLivePlayhead;

  // Multi-bar rests: what comes after the rest ("E4 on 3"), for the "get ready" caption (RS11).
  const nextAfterRest = useMemo(() => {
    const map = new Map<string, string | null>();
    const byNumber = new Map(track.measures.map((measure) => [measure.number, measure]));
    for (const cell of cells) {
      if (cell.kind !== "multirest") continue;
      const measure = byNumber.get(cell.last + 1);
      map.set(cell.key, measure ? firstNoteText(measure, transpose, accidentalStyle, plan) : null);
    }
    return map;
  }, [cells, track, transpose, accidentalStyle, plan]);

  const placeCursor = useCallback((ph: Playhead | null, playing: boolean) => {
    const state = cursorState.current;
    const sheet = sheetRef.current;
    const clear = () => {
      state.line?.setAttribute("visibility", "hidden");
      for (const element of state.current) element.removeAttribute("data-current");
      state.progress?.setAttribute("width", "0");
      state.line = null;
      state.current = [];
      state.progress = null;
    };
    if (!ph || !sheet) { clear(); return; }
    const entry = cellForPlayhead(entries, ph);
    const svg = entry ? systemElements.current.get(entry.systemIndex) : undefined;
    if (!entry || !svg) { clear(); return; }
    const { cell } = entry.placed;
    const reduced = prefersReducedMotion();
    let x: number | null = null;
    const currentIds: string[] = [];
    let progressWidth: number | null = null;
    const cellElement = svg.querySelector(`[data-cell-key="${CSS.escape(cell.key)}"]`);
    if (cell.kind === "bar") {
      const layout = cell.layout;
      const time = Math.min(measureDuration(layout.measure), Math.max(0, ph.fraction) * measureDuration(layout.measure));
      x = entry.placed.x + xAtTime(layout, Math.min(Math.max(time, layout.window.start), layout.window.end));
      layout.voices.forEach((voice, voiceIndex) => {
        let candidate: PlacedBeat | null = null;
        for (const placed of voice.beats) {
          if (placed.beat.grace || placed.beat.kind !== "notes") continue;
          if (placed.beat.start <= time + epsilon && time < placed.beat.start + placed.beat.duration - epsilon) candidate = placed;
        }
        // Early in a split bar's later segment, a note from the previous segment may still sound.
        candidate ??= layout.carryIn.find((placed) => placed.voiceIndex === voiceIndex
          && time < placed.beat.start + placed.beat.duration - epsilon) ?? null;
        // A held (tied) note is not a new attack: keep the note that started it current (RS8).
        if (candidate) currentIds.push(ties.origin.get(candidate.beat.id) ?? candidate.beat.id);
      });
    } else {
      const index = Math.max(0, ph.measure - cell.first);
      const fraction = Math.min(1, Math.max(0, ph.fraction));
      const progress = (index + (reduced ? 1 : fraction)) / cell.measures.length;
      progressWidth = (entry.placed.width - 1) * progress;
      x = entry.placed.x + progressWidth;
      // Live caption: bars to come, then a beat count into the next entry.
      const caption = cellElement?.querySelector(".score-mr-live");
      if (caption) {
        const measure = cell.measures[index] ?? cell.measures[0]!;
        const beats = Math.max(1, Math.round(measureDuration(measure) / beatLength(measure)));
        const beat = Math.min(beats, Math.floor(fraction * beats + epsilon) + 1);
        const room = Number(caption.getAttribute("data-width")) || entry.placed.width;
        const size = Number(caption.getAttribute("data-size")) || TYPE.caption;
        const variants = multiRestCaption(index + 1, cell.measures.length, beat, nextAfterRest.get(cell.key) ?? null);
        const text = variants.find((variant) => textWidth(variant, size) <= room) ?? variants[variants.length - 1]!;
        if (caption.textContent !== text) caption.textContent = text;
      }
    }
    // Line
    const line = svg.querySelector(".score-playhead");
    if (state.line && state.line !== line) state.line.setAttribute("visibility", "hidden");
    const showLine = line && x !== null && !reduced && (playing || ph.fraction > 0.001);
    if (line) {
      if (showLine) {
        line.setAttribute("transform", `translate(${x!.toFixed(2)} 0)`);
        line.setAttribute("visibility", "visible");
      } else line.setAttribute("visibility", "hidden");
    }
    state.line = line;
    // Current notes (an origin may sit in an earlier bar or line).
    const nextCurrent = playing ? currentIds.flatMap((id) => [...sheet.querySelectorAll(`[data-beat="${CSS.escape(id)}"]`)]) : [];
    for (const element of state.current) if (!nextCurrent.includes(element)) element.removeAttribute("data-current");
    for (const element of nextCurrent) element.setAttribute("data-current", "");
    state.current = nextCurrent;
    // Multi-rest progress
    const progress = cell.kind === "multirest" && cellElement ? cellElement.querySelector(".score-mr-progress") : null;
    if (state.progress && state.progress !== progress) state.progress.setAttribute("width", "0");
    if (progress) progress.setAttribute("width", String(playing || ph.fraction > 0 || ph.measure > cell.first ? progressWidth ?? 0 : 0));
    state.progress = progress;
  }, [entries, ties, nextAfterRest]);

  useLayoutEffect(() => {
    if (!interactive || printing) return;
    placeCursor(playhead, isPlaying);
    if (!isPlaying) return;
    let frame = 0;
    const tick = () => {
      const live = getLive.current?.() ?? livePlayhead.current.playhead;
      placeCursor(live, true);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  });

  // ---- Legacy scroll-to-bar ----
  useEffect(() => {
    if (focusMeasure === null || !sheetRef.current) return;
    findMeasureElement(focusMeasure, sheetRef.current.parentElement ?? document)?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center",
    });
  }, [focusMeasure, track]);

  // ---- Interaction ----
  const selectRef = useRef(onSelectMeasure);
  selectRef.current = onSelectMeasure;
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;

  const measureFromEvent = (target: EventTarget | null, clientX?: number): { entry: CellEntry; measure: number } | null => {
    const element = (target as Element | null)?.closest?.("[data-cell-key]");
    if (!element) return null;
    const key = element.getAttribute("data-cell-key");
    const entry = entries.find((item) => item.key === key);
    if (!entry) return null;
    const { cell } = entry.placed;
    if (cell.kind === "multirest" && clientX !== undefined) {
      const hit = element.querySelector(".score-hit");
      const rect = hit?.getBoundingClientRect();
      if (rect && rect.width > 0) {
        const fraction = Math.min(0.999, Math.max(0, (clientX - rect.left) / rect.width));
        return { entry, measure: cell.first + Math.floor(fraction * cell.measures.length) };
      }
    }
    return { entry, measure: cell.first };
  };

  const handleClick = (event: ReactMouseEvent) => {
    const hit = measureFromEvent(event.target, event.clientX);
    if (!hit) return;
    setUserTabKey(hit.entry.focusable ? hit.entry.key : entries.find((entry) => entry.focusable && entry.placed.cell.first === hit.entry.placed.cell.first)?.key ?? null);
    selectRef.current?.(hit.measure, { activate: false, extend: event.shiftKey });
  };
  const handleDoubleClick = (event: ReactMouseEvent) => {
    const hit = measureFromEvent(event.target, event.clientX);
    if (!hit) return;
    window.getSelection()?.removeAllRanges();
    selectRef.current?.(hit.measure, { activate: true, extend: false });
  };

  // Shift-click and fast double-clicks must not start a native text selection across bars (RF3).
  const handleMouseDown = (event: ReactMouseEvent) => {
    if (event.shiftKey || event.detail > 1) event.preventDefault();
  };

  const focusEntry = (entry: CellEntry | undefined, extend: boolean) => {
    if (!entry) return;
    setUserTabKey(entry.key);
    // While playing, reading ahead with the keyboard moves focus only; Enter (or Space) plays from
    // the focused bar (RS6). While parked, the playhead follows focus as before. Shift extends the loop.
    if (!playingRef.current || extend) selectRef.current?.(entry.placed.cell.first, { activate: false, extend });
    requestAnimationFrame(() => {
      const element = sheetRef.current?.querySelector<SVGGElement>(`[data-cell-key="${CSS.escape(entry.key)}"]`);
      element?.focus();
    });
  };

  const handleKeyDown = (event: ReactKeyboardEvent) => {
    const element = (event.target as Element).closest?.("[data-cell-key]");
    if (!element || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = element.getAttribute("data-cell-key");
    const index = focusables.findIndex((entry) => entry.key === key);
    if (index < 0) return;
    const current = focusables[index]!;
    const verticalTarget = (direction: 1 | -1) => {
      const targetSystem = current.systemIndex + direction;
      const center = current.placed.x + current.placed.width / 2;
      let best: CellEntry | undefined;
      let distance = Infinity;
      for (const entry of focusables) {
        if (entry.systemIndex !== targetSystem) continue;
        const d = Math.abs(entry.placed.x + entry.placed.width / 2 - center);
        if (d < distance) { distance = d; best = entry; }
      }
      return best;
    };
    let target: CellEntry | undefined;
    switch (event.key) {
      case "ArrowRight": target = focusables[index + 1]; break;
      case "ArrowLeft": target = focusables[index - 1]; break;
      case "ArrowDown": target = verticalTarget(1); break;
      case "ArrowUp": target = verticalTarget(-1); break;
      case "Home": target = focusables[0]; break;
      case "End": target = focusables[focusables.length - 1]; break;
      case " ":
      case "Enter":
        // A bar is a button: Space activates a keyboard-focused bar like Enter does (RS20). After a
        // mouse click (no focus ring) Space keeps its global play/pause meaning.
        if (event.key === " " && (event.shiftKey || !element.matches(":focus-visible"))) return;
        event.preventDefault();
        event.stopPropagation();
        selectRef.current?.(current.placed.cell.first, { activate: true, extend: false });
        return;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    focusEntry(target, event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight"));
  };

  const activeSystem = activeEntry?.systemIndex ?? -1;
  const activeMeasure = playhead?.measure ?? null;
  const label = useMemo(() => {
    const { part, performer } = splitTrackName(track.name);
    const count = track.measures.length;
    return `${part}${performer ? ` (${performer})` : ""}: letter-note score, ${count} ${count === 1 ? "bar" : "bars"}`;
  }, [track]);

  return <div ref={sheetRef} className="score-sheet" data-layout={printing ? "print" : "screen"} data-density={density}
    data-variant={variant}
    role={interactive ? "region" : undefined} aria-label={interactive ? label : undefined}
    aria-hidden={interactive ? undefined : true}
    onMouseDown={interactive ? handleMouseDown : undefined}
    onClick={interactive ? handleClick : undefined} onDoubleClick={interactive ? handleDoubleClick : undefined}
    onKeyDown={interactive ? handleKeyDown : undefined}>
    {interactive && <p className="sr-only">Each bar is a button. Arrow keys move between bars; Enter or Space plays from the focused bar.</p>}
    <DrumLegend plan={plan} />
    {width > 0 || printing ? systems.map((system, systemIndex) => <SystemView key={`${system.cells[0]?.cell.key ?? systemIndex}`}
      system={system} geometry={geometries[systemIndex]!} systemIndex={systemIndex} isLast={systemIndex === systems.length - 1}
      plan={plan} context={context} showLyrics={showLyrics} scale={scale} printing={printing} interactive={interactive}
      descriptions={descriptions}
      activeKey={systemIndex === activeSystem ? activeKey : null}
      activeMeasure={systemIndex === activeSystem ? activeMeasure : null}
      isPlaying={systemIndex === activeSystem ? isPlaying : false}
      loop={loop && system.cells.some(({ cell }) => cellInLoop(cell, loop)) ? loop : null}
      tabKey={systemIndex === tabSystem ? tabKey : null}
      printWidth={availableWidth}
      registerSystem={registerSystem} />) : null}
  </div>;
}

/** Exposed for the reading key / tests: exact width of a label as drawn in the score. */
export function scoreLabelWidth(name: string, octave: number) {
  return noteLabelMetrics(name, octave).width;
}
