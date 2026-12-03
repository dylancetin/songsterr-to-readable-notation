/**
 * Shared contract between the playback engine (hooks/usePlayback.ts), the
 * transport UI (components/Playback.tsx, ReaderToolbar.tsx) and the score
 * renderer (components/Score.tsx). Types only — implementations live in their
 * owners' files. Change this file only with care: three areas depend on it.
 *
 * Bar numbers are always `Measure.number` (1-based, as shown on the page).
 */

export type PlaybackStatus = "stopped" | "loading" | "counting-in" | "playing" | "paused";

/** Where the playhead is: the bar and how far through it (0..1). */
export type Playhead = { measure: number; fraction: number };

/** Inclusive bar range. */
export type LoopRange = { start: number; end: number };

export type PlaybackController = {
  status: PlaybackStatus;
  /** Current playhead (also while stopped/paused: where Play will start). */
  playhead: Playhead;
  /** True once the user has explicitly placed the playhead (click, bar field, seek, pause). */
  playheadIsUserSet: boolean;
  positionSeconds: number;
  durationSeconds: number;

  /** Start playback. With `fromMeasure`, start at that bar (count-in applies). */
  play: (fromMeasure?: number) => void;
  pause: () => void;
  /** Play/pause toggle (Space). */
  toggle: () => void;
  /** Stop and return to the start position. */
  stop: () => void;
  /** Move the playhead to a bar. Keeps playing if playing. `play: true` starts playback. */
  seekToMeasure: (measure: number, options?: { play?: boolean }) => void;
  seekToSeconds: (seconds: number) => void;
  /** Step bars relative to the playhead (←/→ shortcuts). */
  stepMeasure: (delta: number) => void;

  /** Playback speed multiplier, e.g. 0.5 – 1.0 (1 = written tempo). */
  speed: number;
  setSpeed: (speed: number) => void;
  loop: LoopRange | null;
  setLoop: (loop: LoopRange | null) => void;
  countIn: boolean;
  setCountIn: (enabled: boolean) => void;
  /** 0..1 */
  volume: number;
  setVolume: (volume: number) => void;
  muted: boolean;
  setMuted: (muted: boolean) => void;

  /** Auto-scroll the score to keep the playing bar visible. */
  follow: boolean;
  setFollow: (follow: boolean) => void;

  /** When the playhead is inside a run of ≥2 rest bars: the next bar with notes, else null. */
  nextNoteMeasure: number | null;
  /** First bar that contains a note in this track (null if none). */
  firstNoteMeasure: number | null;
};

/**
 * Props the score renderer accepts for playback/navigation. Score.tsx must
 * accept these (in addition to its rendering props).
 */
export type ScorePlaybackProps = {
  /** Playhead to draw (bar wash + note-level cursor); null hides it. */
  playhead: Playhead | null;
  /** Playing vs parked: playing shows the full wash + moving cursor, parked shows only the bar marker. */
  isPlaying: boolean;
  loop: LoopRange | null;
  /**
   * The user clicked / activated a bar in the score.
   * `activate` = double-click or Enter (play from here); `extend` = shift-click (loop range).
   */
  onSelectMeasure?: (measure: number, gesture: { activate: boolean; extend: boolean }) => void;
  /**
   * (Additive, optional) Read the live playhead from the audio clock without a
   * React render — for a requestAnimationFrame-driven note cursor. `playhead`
   * above is published ~20×/s; this is exact at any instant.
   */
  getLivePlayhead?: () => Playhead;
};

/**
 * DOM contract (implemented by Score.tsx, consumed by scroll/follow logic):
 *  - Each line of music is an element with class `score-system`.
 *  - Each rendered bar — or collapsed multi-bar rest — is an element with
 *    `data-first-measure="N"` and `data-last-measure="M"` (equal for a single bar),
 *    and id `measure-N` for its first bar.
 *  - Use `findMeasureElement(n)` from components/Score.tsx to resolve any bar
 *    number (including bars hidden inside a multi-bar rest) to its element.
 *  - Scroll targets must respect the CSS custom properties `--chrome-top` and
 *    `--chrome-bottom` on :root (maintained by the layout owner).
 */
export const MEASURE_FIRST_ATTR = "data-first-measure";
export const MEASURE_LAST_ATTR = "data-last-measure";
