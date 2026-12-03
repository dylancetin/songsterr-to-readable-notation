import { useId, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode, RefObject } from "react";
import { LoaderCircle, Minus, Pause, Play, Plus, Repeat, RotateCcw, SkipBack, StepBack, StepForward, Volume2, VolumeX } from "lucide-react";
import type { LoopRange, PlaybackController } from "../shared/playback-contract";
import type { ScoreTrack } from "../shared/model";
import { MAX_SPEED, MIN_SPEED, defaultLoopRange, loopToTurnOn, resolveBarInput, stepSpeed } from "../audio/practice";
import type { StartReason } from "../audio/practice";
import { useCoarsePointer } from "../hooks/useLayoutTier";
import type { PreferencesState } from "../hooks/usePreferences";
import { ICON, ICON_LG } from "./icons";

/**
 * Transport UI. Pure presentation on a `PlaybackController` (the engine lives in
 * hooks/usePlayback.ts). ReaderToolbar composes these pieces into the three
 * layout tiers; nothing here knows which tier it is in.
 */

/**
 * The contract plus optional engine extras (hooks/usePlayback.ts `PlaybackEngine`
 * provides them; every piece degrades gracefully without them).
 */
export type TransportController = PlaybackController & Partial<{
  ended: boolean;
  countInBeat: number | null;
  countInBeats: number | null;
  error: string | null;
  hasNotes: boolean;
  metronome: boolean;
  setMetronome: (enabled: boolean) => void;
  backToStart: () => void;
  nudgeSpeed: (steps: number) => void;
  /** Bar Play will start on, and why (RF5). */
  startMeasure: number | null;
  startReason: StartReason | null;
  toggleLoop: () => void;
  setLoopEdge: (edge: "start" | "end", measure?: number) => void;
  skipRest: () => void;
}>;

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

export type Section = { index: number; number: number; name: string };

/** Rehearsal marks (Intro, Verse, …) with their bar index. */
export function trackSections(track: ScoreTrack): Section[] {
  return track.measures.flatMap((measure, index) =>
    measure.marker ? [{ index, number: measure.number, name: measure.marker }] : []);
}

export function sectionAt(sections: Section[], measureNumber: number): Section | null {
  let current: Section | null = null;
  for (const section of sections) {
    if (section.number <= measureNumber) current = section;
    else break;
  }
  return current;
}

export function formatTime(seconds: number) {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const minutes = Math.floor(safe / 60);
  return `${minutes}:${String(Math.floor(safe % 60)).padStart(2, "0")}`;
}

function measureIndex(track: ScoreTrack, number: number) {
  const index = track.measures.findIndex((measure) => measure.number === number);
  return index < 0 ? 0 : index;
}

function lastMeasureNumber(track: ScoreTrack) {
  return track.measures.at(-1)?.number ?? 1;
}

function isActive(playback: PlaybackController) {
  return playback.status === "playing" || playback.status === "counting-in";
}

export function formatSpeed(speed: number) {
  return `${Math.round(speed * 100)}%`;
}

/** The one default loop (practice.ts `defaultLoopRange`): the current section if 2–16 bars, else 4 bars. */
export function defaultLoop(track: ScoreTrack, measure: number): LoopRange {
  return defaultLoopRange(trackSections(track).map((section) => section.number), lastMeasureNumber(track), measure);
}

/** Loop on/off, the same everywhere (button, L, settings): engine `toggleLoop`, else the same rule locally. */
function toggleLoop(playback: TransportController, track: ScoreTrack, lastLoop: LoopRange | null) {
  if (playback.toggleLoop) { playback.toggleLoop(); return; }
  if (playback.loop) { playback.setLoop(null); return; }
  const measure = playback.playhead.measure;
  playback.setLoop(loopToTurnOn(lastLoop, measure, defaultLoop(track, measure)));
}

/** Where Play will start (RF5): the engine's decision, else the playhead. */
function startOf(playback: TransportController): { measure: number; reason: StartReason | null } {
  if (playback.startMeasure != null) return { measure: playback.startMeasure, reason: playback.startReason ?? null };
  const smart = !playback.playheadIsUserSet && playback.status === "stopped" && playback.firstNoteMeasure !== null;
  return smart ? { measure: playback.firstNoteMeasure!, reason: "first-note" } : { measure: playback.playhead.measure, reason: "resume" };
}

export function loopLabel(loop: LoopRange) {
  return loop.start === loop.end ? `bar ${loop.start}` : `bars ${loop.start}–${loop.end}`;
}

/* ------------------------------------------------------------------ */
/* Play / Back to start                                                 */
/* ------------------------------------------------------------------ */

export function PlayButton({ playback, className = "" }: { playback: TransportController; className?: string }) {
  const active = isActive(playback);
  const loading = playback.status === "loading";
  const hasNotes = playback.hasNotes ?? playback.firstNoteMeasure !== null;
  const replay = !active && playback.ended === true;
  // The label is the only preview of where Play starts, so it uses the same decision as Play (RF5).
  const start = startOf(playback).measure;
  const label = loading ? "Loading sound" : active ? "Pause" : replay ? `Play again from bar ${start}`
    : playback.status === "paused" ? `Resume at bar ${start}` : `Play from bar ${start}`;
  return (
    <button
      className={`button button-now transport-play ${className}`}
      type="button"
      disabled={!hasNotes}
      aria-label={hasNotes ? label : "This part has no notes to play"}
      title={hasNotes ? `${label} (Space)` : "This part has no notes to play"}
      data-state={active ? "active" : playback.status}
      onClick={() => playback.toggle()}
    >
      {loading ? <LoaderCircle className="spin" {...ICON_LG} /> : active ? <Pause {...ICON_LG} fill="currentColor" /> : replay ? <RotateCcw {...ICON_LG} /> : <Play {...ICON_LG} fill="currentColor" />}
      <span className="transport-play-label">{active ? "Pause" : replay ? "Replay" : "Play"}</span>
    </button>
  );
}

export function BackToStartButton({ playback, track, className = "" }: { playback: TransportController; track: ScoreTrack; className?: string }) {
  const atStart = playback.status === "stopped" && !playback.playheadIsUserSet && !playback.ended;
  const target = playback.loop?.start ?? playback.firstNoteMeasure ?? track.measures[0]?.number ?? 1;
  const label = playback.loop ? `Back to loop start, bar ${playback.loop.start}` : "Back to start";
  return (
    <button
      className={`icon-button is-outlined transport-back ${className}`}
      type="button"
      disabled={atStart}
      data-parked={atStart || undefined}
      aria-label={label}
      title={`${label} (Home)`}
      onClick={() => {
        if (playback.backToStart) playback.backToStart();
        else if (isActive(playback)) playback.seekToMeasure(target);
        else if (playback.loop) playback.seekToMeasure(playback.loop.start);
        else playback.stop();
      }}
    >
      <SkipBack {...ICON} fill="currentColor" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Bar readout                                                          */
/* ------------------------------------------------------------------ */

/**
 * Second readout line: section, time, and state hints (count-in, smart start,
 * long rests, speed). `short` is the compact tier's form, so the bar number
 * always fits beside Play (RV9).
 */
export function readoutDetail(playback: TransportController, track: ScoreTrack, sections: Section[], options: { speed: boolean; short?: boolean }) {
  const parts: string[] = [];
  const short = options.short === true;
  if (playback.error) return playback.error;
  if (playback.status === "counting-in") parts.push(playback.countInBeat && playback.countInBeats ? `Count-in ${playback.countInBeat} of ${playback.countInBeats}` : "Count-in…");
  else if (playback.ended && playback.status === "stopped") parts.push("End");
  else if (!playback.playheadIsUserSet && playback.status === "stopped" && playback.hasNotes !== false) {
    // Smart start (F2/RF5): say where Play will begin — the same bar the Play label names.
    const { measure, reason } = startOf(playback);
    if (reason === "visible") return short ? `Starts bar ${measure}` : `Starts at the top line · bar ${measure}`;
    if (reason === "loop") return short ? `Starts bar ${measure}` : `Loop · starts at bar ${measure}`;
    if (measure !== (track.measures[0]?.number ?? 1)) return short ? `Starts bar ${measure}` : `Play starts at bar ${measure}`;
    const section = sectionAt(sections, playback.playhead.measure);
    if (section) parts.push(section.name);
  } else if (playback.nextNoteMeasure != null) {
    // A long rest (RF18): say when the notes come back; Skip sits beside this line.
    parts.push(short ? `Rest to bar ${playback.nextNoteMeasure}` : `Rest · notes at bar ${playback.nextNoteMeasure}`);
    if (short) return parts.join(" · ");
  } else {
    const section = sectionAt(sections, playback.playhead.measure);
    if (section) parts.push(section.name);
  }
  parts.push(`${formatTime(playback.positionSeconds)} / ${formatTime(playback.durationSeconds)}`);
  if (options.speed && Math.abs(playback.speed - 1) > 0.001) parts.push(formatSpeed(playback.speed));
  return parts.join(" · ");
}

/** "Skip" a long rest (RF18): jumps to the next bar with notes. */
function SkipRestButton({ playback, className = "" }: { playback: TransportController; className?: string }) {
  const target = playback.nextNoteMeasure;
  // Untouched and stopped, smart start already skips the leading rests ("Starts bar 9").
  const smartStart = !playback.playheadIsUserSet && playback.status === "stopped";
  if (target == null || smartStart || playback.status === "counting-in") return null;
  return (
    <button
      className={`readout-skip ${className}`}
      type="button"
      aria-label={`Skip the rest, go to bar ${target}`}
      title={`Skip to bar ${target} (S)`}
      onClick={() => (playback.skipRest ? playback.skipRest() : playback.seekToMeasure(target))}
    >
      Skip
    </button>
  );
}

/**
 * "Bar [12] / 83" — the readout IS the bar field (F9): it always shows the
 * playhead; focus it (or press G) to type a bar and press Enter. Out-of-range
 * numbers clamp and gaps in the numbering snap to the nearest bar (RF9), so
 * there is no invalid input; an empty field just reverts.
 */
export function BarField({ playback, track, onJump, showDetail = true, inputRef }: {
  playback: TransportController;
  track: ScoreTrack;
  /** Move the playhead and scroll the score to a bar. */
  onJump: (measure: number) => void;
  showDetail?: boolean;
  /** The input element (e.g. initial focus of the Go-to sheet, RF21). */
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const sections = useMemo(() => trackSections(track), [track]);
  const numbers = useMemo(() => track.measures.map((measure) => measure.number), [track]);
  const [draft, setDraft] = useState<string | null>(null);
  const ownInput = useRef<HTMLInputElement | null>(null);
  const input = inputRef ?? ownInput;
  const last = lastMeasureNumber(track);

  function submit() {
    const number = resolveBarInput(draft ?? "", numbers);
    setDraft(null);
    input.current?.blur();
    if (number !== null) onJump(number);
  }

  return (
    <div className="readout bar-field">
      <div className="readout-main">
        <label htmlFor={`${id}-bar`}>Bar</label>
        <input
          ref={input}
          id={`${id}-bar`}
          className="bar-field-input"
          data-shortcut="bar-field"
          type="text"
          inputMode="numeric"
          enterKeyHint="go"
          autoComplete="off"
          size={Math.max(2, String(last).length)}
          value={draft ?? String(playback.playhead.measure)}
          aria-label={`Bar, ${playback.playhead.measure} of ${last}. Type a bar number and press Enter to go there.`}
          onFocus={(event) => {
            setDraft(String(playback.playhead.measure));
            const target = event.currentTarget;
            requestAnimationFrame(() => target.select());
          }}
          onBlur={() => setDraft(null)}
          // Keep what was typed ("12.5") and read the bar at Enter (→ 12), so the field never jumps under the cursor.
          onChange={(event) => setDraft(event.target.value.replace(/[^\d.,]/g, "").slice(0, 7))}
          onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); submit(); }
            else if (event.key === "Escape") {
              // Nothing typed: let Escape through so an enclosing sheet (Go to) closes in one press.
              if (draft === null || draft === String(playback.playhead.measure)) return;
              event.preventDefault(); event.stopPropagation(); setDraft(null); event.currentTarget.blur();
            }
          }}
        />
        <span className="readout-total">/ {last}</span>
      </div>
      {showDetail && (
        <div className="readout-detail-row">
          <span className="readout-detail" aria-hidden="true">{readoutDetail(playback, track, sections, { speed: false })}</span>
          <SkipRestButton playback={playback} />
        </div>
      )}
    </div>
  );
}

/** Compact-tier readout: a button that opens the position sheet. */
export function BarReadoutButton({ playback, track, onClick, expanded, controls, buttonRef }: {
  playback: TransportController;
  track: ScoreTrack;
  onClick: () => void;
  expanded: boolean;
  controls: string;
  buttonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const sections = useMemo(() => trackSections(track), [track]);
  const last = lastMeasureNumber(track);
  return (
    <div className="readout-slot">
    <button
      ref={buttonRef}
      className="readout readout-button"
      type="button"
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-controls={controls}
      aria-label={`Bar ${playback.playhead.measure} of ${last}. Go to a bar`}
      onClick={onClick}
    >
      <span className="readout-main">
        <span className="readout-bar">Bar {playback.playhead.measure}</span>
        <span className="readout-total">/ {last}</span>
        {playback.loop && <Repeat className="readout-loop" size={14} strokeWidth={2} aria-hidden="true" />}
      </span>
      <span className="readout-detail">{readoutDetail(playback, track, sections, { speed: true, short: true })}</span>
    </button>
    <SkipRestButton playback={playback} className="is-chip" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Seek slider with section ticks (V20, F24)                            */
/* ------------------------------------------------------------------ */

export function SeekSlider({ playback, track, label = "Position" }: { playback: TransportController; track: ScoreTrack; label?: string }) {
  const sections = useMemo(() => trackSections(track), [track]);
  const count = Math.max(1, track.measures.length);
  const live = measureIndex(track, playback.playhead.measure) + Math.min(0.999, Math.max(0, playback.playhead.fraction || 0));
  const [preview, setPreview] = useState<number | null>(null);
  const dragging = useRef(false);
  const value = preview ?? live;
  const previewIndex = Math.min(count - 1, Math.max(0, Math.floor(value)));
  const previewMeasure = track.measures[previewIndex];
  const previewSection = previewMeasure ? sectionAt(sections, previewMeasure.number) : null;
  const disabled = playback.firstNoteMeasure === null && playback.durationSeconds === 0;

  function commit(raw: number) {
    const index = Math.min(count - 1, Math.max(0, Math.floor(raw)));
    const measure = track.measures[index];
    if (measure) playback.seekToMeasure(measure.number);
  }

  function seekIndex(index: number) {
    const measure = track.measures[Math.min(count - 1, Math.max(0, index))];
    if (measure) playback.seekToMeasure(measure.number);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const index = measureIndex(track, playback.playhead.measure);
    switch (event.key) {
      case "ArrowLeft": case "ArrowDown": playback.stepMeasure(-1); break;
      case "ArrowRight": case "ArrowUp": playback.stepMeasure(1); break;
      case "PageUp": {
        const previous = [...sections].reverse().find((section) => section.index < index);
        seekIndex(previous ? previous.index : Math.max(0, index - 8));
        break;
      }
      case "PageDown": {
        const next = sections.find((section) => section.index > index);
        seekIndex(next ? next.index : Math.min(count - 1, index + 8));
        break;
      }
      case "Home": seekIndex(0); break;
      case "End": seekIndex(count - 1); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function endDrag() {
    if (!dragging.current) return;
    dragging.current = false;
    if (preview !== null) commit(preview);
    setPreview(null);
  }

  const percent = (value / count) * 100;
  const valueText = `Bar ${previewMeasure?.number ?? 1} of ${lastMeasureNumber(track)}${previewSection ? `, ${previewSection.name}` : ""}, ${formatTime(playback.positionSeconds)} of ${formatTime(playback.durationSeconds)}`;

  return (
    <div className={`seek${preview !== null ? " is-dragging" : ""}`}>
      <div className="seek-ticks" aria-hidden="true">
        {sections.filter((section) => section.index > 0).map((section) => (
          <span key={section.index} className="seek-tick" style={{ left: `${(section.index / count) * 100}%` }} title={`${section.name} · bar ${section.number}`} />
        ))}
        {playback.loop && (
          <span
            className="seek-loop"
            style={{
              left: `${(measureIndex(track, playback.loop.start) / count) * 100}%`,
              width: `${((measureIndex(track, playback.loop.end) + 1 - measureIndex(track, playback.loop.start)) / count) * 100}%`,
            }}
          />
        )}
      </div>
      <input
        className="range seek-range"
        type="range"
        min={0}
        max={count}
        step="any"
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={valueText}
        style={{ "--fill": `${percent}%` } as CSSProperties}
        onPointerDown={() => { dragging.current = true; }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onBlur={endDrag}
        onKeyDown={onKeyDown}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (dragging.current) setPreview(next);
          else commit(next);
        }}
      />
      {preview !== null && previewMeasure && (
        <span className="seek-bubble" style={{ left: `${percent}%` }} aria-hidden="true">
          Bar {previewMeasure.number}{previewSection ? ` · ${previewSection.name}` : ""}
        </span>
      )}
    </div>
  );
}

/** Thin progress line on the compact bottom bar's top edge (decorative; the sheet has the real slider). */
export function ProgressLine({ playback, track }: { playback: TransportController; track: ScoreTrack }) {
  const count = Math.max(1, track.measures.length);
  const live = measureIndex(track, playback.playhead.measure) + Math.min(0.999, Math.max(0, playback.playhead.fraction || 0));
  return (
    <span className="progress-line" aria-hidden="true">
      <span style={{ transform: `scaleX(${Math.min(1, live / count)})` }} />
    </span>
  );
}

/** Previous / next bar buttons (M17). */
export function StepBarButtons({ playback, track }: { playback: TransportController; track: ScoreTrack }) {
  const first = track.measures[0]?.number ?? 1;
  const last = lastMeasureNumber(track);
  return (
    <>
      <button className="icon-button is-outlined" type="button" aria-label="Previous bar" title="Previous bar (←)" disabled={playback.playhead.measure <= first} onClick={() => playback.stepMeasure(-1)}>
        <StepBack {...ICON} />
      </button>
      <button className="icon-button is-outlined" type="button" aria-label="Next bar" title="Next bar (→)" disabled={playback.playhead.measure >= last} onClick={() => playback.stepMeasure(1)}>
        <StepForward {...ICON} />
      </button>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Practice controls: speed, loop, volume                               */
/* ------------------------------------------------------------------ */

/**
 * Speed −/+ in 5 % steps over the one range (40–125 %, practice.ts) — the same
 * steps and limits as the − / + keys and shared links (RF7).
 */
export function SpeedStepper({ playback, labelledBy, compact = false }: { playback: TransportController; labelledBy?: string; compact?: boolean }) {
  const { speed } = playback;
  const nudge = (steps: number) => (playback.nudgeSpeed ? playback.nudgeSpeed(steps) : playback.setSpeed(stepSpeed(speed, steps)));
  return (
    <div className={`stepper speed-stepper${compact ? " is-compact" : ""}`} role="group" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : "Speed"}>
      <button type="button" aria-label="Slower" title="Slower (−)" disabled={speed <= MIN_SPEED + 0.001} onClick={() => nudge(-1)}><Minus {...ICON} /></button>
      <output className={`stepper-value${Math.abs(speed - 1) > 0.001 ? " is-changed" : ""}`} aria-live="polite" aria-label={`Speed ${formatSpeed(speed)}`}>{formatSpeed(speed)}</output>
      <button type="button" aria-label="Faster" title="Faster (+)" disabled={speed >= MAX_SPEED - 0.001} onClick={() => nudge(1)}><Plus {...ICON} /></button>
    </div>
  );
}

/**
 * Visual sync (RS9): delay the cursor for outputs that report their latency
 * wrongly (some Bluetooth headphones). −100…+300 ms in 25 ms steps.
 */
export function VisualSyncControl({ preferences: { preferences, setPreferences }, labelledBy }: { preferences: PreferencesState; labelledBy?: string }) {
  const value = preferences.visualSyncMs;
  const set = (next: number) => setPreferences({ visualSyncMs: Math.min(300, Math.max(-100, next)) });
  const shown = value === 0 ? "0 ms" : `${value > 0 ? "+" : "−"}${Math.abs(value)} ms`;
  return (
    <div className="stepper is-compact visual-sync-stepper" role="group" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : "Visual sync"}>
      <button type="button" aria-label="Cursor earlier" disabled={value <= -100} onClick={() => set(value - 25)}><Minus {...ICON} /></button>
      <output className={`stepper-value${value !== 0 ? " is-changed" : ""}`} aria-live="polite" aria-label={`Cursor delay ${shown}`}>{shown}</output>
      <button type="button" aria-label="Cursor later" disabled={value >= 300} onClick={() => set(value + 25)}><Plus {...ICON} /></button>
    </div>
  );
}

/** How to choose loop bars on this device (RF2/RV17): shift-click needs a keyboard. */
export function loopRangeHint(coarse: boolean): string {
  return coarse ? "Set the start and end in Settings." : "Shift-click bars in the score to set the range.";
}

/**
 * Loop on/off — the same toggle as L (RF8): the last loop while the playhead is
 * inside it, else this section (2–16 bars) or 4 bars.
 */
export function LoopButton({ playback, track, showLabel = true, className = "" }: { playback: TransportController; track: ScoreTrack; showLabel?: boolean; className?: string }) {
  const lastLoop = useRef<LoopRange | null>(null);
  const coarse = useCoarsePointer();
  const { loop } = playback;
  if (loop) lastLoop.current = loop;
  const label = loop ? `Loop ${loopLabel(loop)} — on` : "Loop this section";
  return (
    <button
      className={`button transport-loop ${showLabel ? "" : "is-icon"} ${className}`}
      type="button"
      aria-pressed={loop !== null}
      aria-label={loop ? `Loop ${loopLabel(loop)}` : "Loop"}
      title={coarse ? `${label}. ${loopRangeHint(true)}` : `${label} (L). ${loopRangeHint(false)}`}
      onClick={() => toggleLoop(playback, track, lastLoop.current)}
    >
      <Repeat {...ICON} />
      {showLabel && <span>{loop ? (loop.start === loop.end ? `${loop.start}` : `${loop.start}–${loop.end}`) : "Loop"}</span>}
    </button>
  );
}

export function VolumeControl({ playback, withSlider = true }: { playback: TransportController; withSlider?: boolean }) {
  const id = useId();
  const percent = Math.round(playback.volume * 100);
  const silent = playback.muted || percent === 0;
  return (
    <div className="volume">
      <button
        className="icon-button volume-mute"
        type="button"
        aria-pressed={playback.muted}
        aria-label={playback.muted ? "Unmute" : "Mute"}
        title={playback.muted ? "Unmute" : "Mute"}
        onClick={() => playback.setMuted(!playback.muted)}
      >
        {silent ? <VolumeX {...ICON} /> : <Volume2 {...ICON} />}
      </button>
      {withSlider && (
        <>
          <label className="sr-only" htmlFor={`${id}-volume`}>Volume</label>
          <input
            id={`${id}-volume`}
            className="range volume-range"
            type="range"
            min={0}
            max={100}
            step={5}
            value={playback.muted ? 0 : percent}
            aria-valuetext={playback.muted ? "Muted" : `${percent}%`}
            style={{ "--fill": `${playback.muted ? 0 : percent}%` } as CSSProperties}
            onChange={(event) => {
              const next = Number(event.target.value) / 100;
              if (playback.muted && next > 0) playback.setMuted(false);
              playback.setVolume(next);
            }}
          />
        </>
      )}
    </div>
  );
}

/** Small accessible switch (role="switch") used for count-in, follow, lyrics… */
export function Switch({ checked, onChange, label, description, disabled }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <button
      className="switch-row"
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={description ? `${id}-desc` : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-copy">
        <span className="switch-label">{label}</span>
        {description && <span id={`${id}-desc`} className="switch-description">{description}</span>}
      </span>
      <span className="switch-track" aria-hidden="true"><span className="switch-thumb" /></span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Loop editor (Settings: Practice)                                     */
/* ------------------------------------------------------------------ */

/**
 * Loop row for the Settings sheet/popover (RF2, RV17). Off: one button that
 * loops this section — the same default as the Loop button and L. On: start and
 * end steppers, plus "Start at bar N" / "End at bar N" (N = the playhead) so a
 * tap on a bar and one button defines the loop without a Shift key.
 * Markup matches SettingsSheet's rows (`setting-row` / `setting-copy` / `setting-control`).
 */
export function LoopEditor({ playback, track }: { playback: TransportController; track: ScoreTrack }) {
  const id = useId();
  const coarse = useCoarsePointer();
  const lastLoop = useRef<LoopRange | null>(null);
  const { loop } = playback;
  if (loop) lastLoop.current = loop;
  const first = track.measures[0]?.number ?? 1;
  const last = lastMeasureNumber(track);
  const here = playback.playhead.measure;
  const section = sectionAt(trackSections(track), here);
  const fallback = defaultLoop(track, here);
  if (!loop) {
    const sectionLoop = section && fallback.start === section.number;
    return (
      <div className="setting-row loop-editor is-off">
        <div className="setting-copy">
          <span className="setting-label" id={`${id}-loop`}>Loop</span>
          <span className="setting-hint">
            {coarse ? "Off. Loop repeats this section; set the bars after turning it on." : "Off. Shift-click two bars in the score to loop them."}
          </span>
        </div>
        <div className="setting-control">
          <button className="button" type="button" aria-describedby={`${id}-loop`} onClick={() => toggleLoop(playback, track, lastLoop.current)}>
            <Repeat {...ICON} /><span>{sectionLoop ? `Loop “${section.name}”` : `Loop ${loopLabel(fallback)}`}</span>
          </button>
        </div>
      </div>
    );
  }
  const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
  const setStart = (start: number) => playback.setLoop({ start: clamp(start, first, loop.end), end: loop.end });
  const setEnd = (end: number) => playback.setLoop({ start: loop.start, end: clamp(end, loop.start, last) });
  const setEdge = (edge: "start" | "end") => {
    if (playback.setLoopEdge) playback.setLoopEdge(edge, here);
    else playback.setLoop(edge === "start" ? { start: here, end: Math.max(here, loop.end) } : { start: Math.min(here, loop.start), end: here });
  };
  return (
    <div className="setting-row loop-editor">
      <div className="setting-copy">
        <span className="setting-label" id={`${id}-loop`}>Loop</span>
        <span className="setting-hint">
          Repeats {loopLabel(loop)}. {coarse ? "Tap a bar, then set it as the start or end below." : "Shift-click a bar to move the nearer end."}
        </span>
      </div>
      <div className="setting-control loop-range" role="group" aria-labelledby={`${id}-loop`}>
        <div className="stepper is-compact" role="group" aria-label="Loop start bar">
          <button type="button" aria-label="Loop starts one bar earlier" disabled={loop.start <= first} onClick={() => setStart(loop.start - 1)}><Minus {...ICON} /></button>
          <output className="stepper-value" aria-label={`Loop starts at bar ${loop.start}`}>{loop.start}</output>
          <button type="button" aria-label="Loop starts one bar later" disabled={loop.start >= loop.end} onClick={() => setStart(loop.start + 1)}><Plus {...ICON} /></button>
        </div>
        <span className="loop-to" aria-hidden="true">to</span>
        <div className="stepper is-compact" role="group" aria-label="Loop end bar">
          <button type="button" aria-label="Loop ends one bar earlier" disabled={loop.end <= loop.start} onClick={() => setEnd(loop.end - 1)}><Minus {...ICON} /></button>
          <output className="stepper-value" aria-label={`Loop ends at bar ${loop.end}`}>{loop.end}</output>
          <button type="button" aria-label="Loop ends one bar later" disabled={loop.end >= last} onClick={() => setEnd(loop.end + 1)}><Plus {...ICON} /></button>
        </div>
        <button className="button button-quiet" type="button" onClick={() => playback.setLoop(null)}>Off</button>
      </div>
      <div className="loop-edges" role="group" aria-label={`Set the loop from the playhead, bar ${here}`}>
        <button className="button" type="button" disabled={here === loop.start} onClick={() => setEdge("start")}>
          Start at bar {here}
        </button>
        <button className="button" type="button" disabled={here === loop.end} onClick={() => setEdge("end")}>
          End at bar {here}
        </button>
      </div>
    </div>
  );
}
