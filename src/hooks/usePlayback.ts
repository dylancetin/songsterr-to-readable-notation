/**
 * usePlayback — the playback engine behind the shared `PlaybackController`
 * contract (shared/playback-contract.ts). One ScorePlayer lives for the whole
 * session; the transport (Playback.tsx), the score and the keyboard all drive
 * the same playhead through the object returned here.
 *
 * Additive extensions to PlaybackController (all optional to consume; the
 * object returned is a `PlaybackEngine`, which is assignable to
 * `PlaybackController`):
 *  - `ended`            the last run reached the end of the part (F19: show "Replay";
 *                       Play starts again from the first note).
 *  - `countInBeat` / `countInBeats`  1-based beat while `status === "counting-in"`.
 *  - `error`            sound could not start (e.g. autoplay blocked), else null.
 *  - `hasNotes`         false for an empty part (Play disabled).
 *  - `metronome` / `setMetronome`  click on every beat during playback.
 *  - `nudgeSpeed(steps)` relative speed change in 5 % steps (key-repeat safe).
 *  - `backToStart()`    F8 "Back to start": loop start, else first note, pressed
 *                       again → bar 1. Keeps playing if playing.
 *  - `getLivePositionSeconds()` / `getLivePlayhead()`  read the audio clock directly,
 *                       for requestAnimationFrame loops (note cursor) without React renders.
 *  - `navigationId`     increments on every explicit user navigation (play, seek, step,
 *                       stop, back to start); the follow-scroll hook uses it to re-attach
 *                       and reveal the playhead.
 *  - `firstMeasureNumber` / `lastMeasureNumber`  bar range of the part.
 *  - `startMeasure` / `startReason`  the bar Play will start on and why (RF5) —
 *                       the same decision `play()` makes, so labels never disagree.
 *  - `toggleLoop()`     the one loop toggle (Loop button, L): off, or the last loop
 *                       while the playhead is inside it, else the default loop (RF8).
 *  - `setLoopEdge(edge, measure?)`  "Start/End at bar N" (defaults to the playhead).
 *  - `skipRest()`       jump to `nextNoteMeasure` (RF18).
 *  - Live positions are compensated for audio output latency plus the
 *    `visualSyncMs` preference (RS9).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ScorePlayer } from "../audio/player";
import type { PlayerSnapshot } from "../audio/player";
import {
  backToStartSeconds, clampMeasure, clampSpeed, countInFor, defaultLoopRange, firstNoteMeasure, loopSeconds, loopToTurnOn,
  nextNoteMeasure, normalizeLoop, playheadAt, resolveStartMeasure, resolveStartSeconds, secondsForMeasure, secondsForPlayhead,
  setLoopEdge as moveLoopEdge, stepSeconds, stepSpeed,
} from "../audio/practice";
import type { StartReason } from "../audio/practice";
import { buildPlaybackTimeline } from "../audio/timeline";
import type { PlaybackTimeline } from "../audio/timeline";
import type { ScoreTrack } from "../shared/model";
import type { LoopRange, PlaybackController, Playhead } from "../shared/playback-contract";
import type { PreferencesState } from "./usePreferences";

export type PlaybackEngine = PlaybackController & {
  ended: boolean;
  countInBeat: number | null;
  countInBeats: number | null;
  error: string | null;
  hasNotes: boolean;
  metronome: boolean;
  setMetronome: (enabled: boolean) => void;
  backToStart: () => void;
  nudgeSpeed: (steps: number) => void;
  getLivePositionSeconds: () => number;
  getLivePlayhead: () => Playhead;
  navigationId: number;
  firstMeasureNumber: number;
  lastMeasureNumber: number;
  startMeasure: number | null;
  startReason: StartReason | null;
  toggleLoop: () => void;
  setLoopEdge: (edge: "start" | "end", measure?: number) => void;
  skipRest: () => void;
};

export type UsePlaybackOptions = {
  track: ScoreTrack | null;
  /** Identity of the open song. Changing it resets the playhead; a part switch within a song keeps it (F10). */
  songKey: string | null;
  transpose: number;
  preferences: PreferencesState;
  /** Speed from the URL (`speed=75`), which wins over the stored preference on first load. */
  initialSpeed?: number | null;
  /**
   * Smart start: the first bar of the topmost fully visible line when the
   * reader has scrolled past the first line, else null. Called at Play time.
   */
  getVisibleStartMeasure?: () => number | null;
  /**
   * The same value, kept current while the reader scrolls (useVisibleStartMeasure),
   * so the Play label can say where Play will start before it is pressed.
   */
  visibleStartMeasure?: number | null;
  /** Shown on lock screens / hardware media controls. */
  mediaTitle?: string | null;
};

const INITIAL_SNAPSHOT: PlayerSnapshot = { status: "stopped", position: 0, ended: false, countInBeat: null, countInBeats: null, error: null };
const EMPTY_TIMELINE: PlaybackTimeline = { notes: [], measures: [], clicks: [], duration: 0 };

export function usePlayback({
  track, songKey, transpose, preferences: { preferences, setPreferences }, initialSpeed = null, getVisibleStartMeasure,
  visibleStartMeasure = null, mediaTitle = null,
}: UsePlaybackOptions): PlaybackEngine {
  const timeline = useMemo(() => (track ? buildPlaybackTimeline(track) : EMPTY_TIMELINE), [track]);
  const [snapshot, setSnapshot] = useState<PlayerSnapshot>(INITIAL_SNAPSHOT);
  const [userSet, setUserSet] = useState(false);
  const [speed, setSpeedState] = useState(() => clampSpeed(initialSpeed ?? preferences.speed));
  const [loop, setLoopState] = useState<LoopRange | null>(null);
  const [navigationId, setNavigationId] = useState(0);
  const playerRef = useRef<ScorePlayer | null>(null);
  const { volume, muted, countIn, follow, metronome, visualSyncMs } = preferences;
  /** First bars of rehearsal marks, for the default loop. */
  const sectionStarts = useMemo(() => (track ? track.measures.flatMap((measure) => (measure.marker ? [measure.number] : [])) : []), [track]);
  /** The last loop that was on, so switching the loop back on restores it (RF8). */
  const lastLoop = useRef<LoopRange | null>(null);
  if (loop) lastLoop.current = loop;

  const latest = useRef({ timeline, snapshot, userSet, loop, countIn, speed, getVisibleStartMeasure, setPreferences, sectionStarts });
  latest.current = { timeline, snapshot, userSet, loop, countIn, speed, getVisibleStartMeasure, setPreferences, sectionStarts };

  // One player for the session. Settings are pushed again below on (re)creation.
  const [playerGeneration, setPlayerGeneration] = useState(0);
  useEffect(() => {
    const player = new ScorePlayer(setSnapshot);
    playerRef.current = player;
    setPlayerGeneration((value) => value + 1);
    return () => {
      player.dispose();
      if (playerRef.current === player) playerRef.current = null;
    };
  }, []);

  // Swap the timeline: keep the playhead for a part switch in the same song, reset for a new song.
  const previous = useRef<{ timeline: PlaybackTimeline; songKey: string | null; player: ScorePlayer | null }>({ timeline: EMPTY_TIMELINE, songKey: null, player: null });
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    const before = previous.current;
    previous.current = { timeline, songKey, player };
    if (before.player === player && before.timeline === timeline) return;
    const samePiece = before.player === player && before.songKey === songKey && songKey !== null && before.timeline.measures.length > 0;
    if (samePiece && timeline.measures.length > 0) {
      const live = player.position();
      const playhead = playheadAt(before.timeline, live);
      player.setTimeline(timeline, secondsForPlayhead(timeline, playhead, live) ?? 0);
    } else {
      player.stop(0);
      player.setTimeline(timeline, 0);
      setUserSet(false);
      setLoopState(null);
      lastLoop.current = null;
    }
  }, [timeline, songKey, playerGeneration]);

  useEffect(() => { playerRef.current?.setTranspose(transpose); }, [transpose, playerGeneration]);
  useEffect(() => { playerRef.current?.setSpeed(speed); }, [speed, playerGeneration]);
  // Remember speed changes (not the URL-provided initial value).
  const persistedSpeed = useRef(speed);
  useEffect(() => {
    if (speed === persistedSpeed.current) return;
    persistedSpeed.current = speed;
    setPreferences({ speed });
  }, [speed, setPreferences]);
  useEffect(() => { playerRef.current?.setVolume(volume); }, [volume, playerGeneration]);
  useEffect(() => { playerRef.current?.setMuted(muted); }, [muted, playerGeneration]);
  useEffect(() => { playerRef.current?.setMetronome(metronome); }, [metronome, playerGeneration]);
  useEffect(() => { playerRef.current?.setVisualOffset(visualSyncMs / 1000); }, [visualSyncMs, playerGeneration]);
  useEffect(() => {
    const player = playerRef.current;
    if (!player) return;
    player.setLoop(loop ? loopSeconds(timeline, loop, player.position()) : null);
  }, [loop, timeline, playerGeneration]);

  const controls = useMemo(() => {
    const player = () => playerRef.current;
    const navigate = () => setNavigationId((value) => value + 1);
    const active = () => {
      const status = latest.current.snapshot.status;
      return status === "playing" || status === "counting-in" || status === "loading";
    };
    const countInAt = (from: number) => {
      const { countIn: enabled, timeline: current, speed: rate } = latest.current;
      return enabled ? countInFor(current, from, rate) : null;
    };
    const startAt = (from: number) => {
      const current = player();
      if (!current) return;
      void current.play({ from, countIn: countInAt(from) });
    };

    function play(fromMeasure?: number) {
      const current = player();
      const state = latest.current;
      if (!current || state.timeline.notes.length === 0) return;
      navigate();
      if (fromMeasure !== undefined) {
        const from = secondsForMeasure(state.timeline, clampMeasure(state.timeline, fromMeasure), current.position()) ?? 0;
        setUserSet(true);
        if (active()) current.seek(from);
        else startAt(from);
        return;
      }
      if (active()) return;
      const from = resolveStartSeconds({
        timeline: state.timeline,
        position: current.position(),
        userSet: state.userSet,
        ended: state.snapshot.ended,
        loop: state.loop,
        visibleMeasure: state.userSet ? null : state.getVisibleStartMeasure?.() ?? null,
      });
      startAt(from);
    }

    function pause() {
      const current = player();
      if (!current || !active()) return;
      current.pause();
      setUserSet(true);
    }

    function toggle() {
      if (active()) pause();
      else play();
    }

    function stop() {
      const current = player();
      if (!current) return;
      const { loop: range, timeline: currentTimeline } = latest.current;
      const start = range ? loopSeconds(currentTimeline, range)?.start ?? 0 : 0;
      current.stop(start);
      setUserSet(false);
      navigate();
    }

    function seekToSeconds(seconds: number) {
      const current = player();
      if (!current) return;
      setUserSet(true);
      navigate();
      current.seek(seconds);
    }

    function seekToMeasure(measure: number, options?: { play?: boolean }) {
      const current = player();
      const { timeline: currentTimeline } = latest.current;
      if (!current || currentTimeline.measures.length === 0) return;
      const from = secondsForMeasure(currentTimeline, clampMeasure(currentTimeline, measure), current.position()) ?? 0;
      setUserSet(true);
      navigate();
      if (options?.play && !active() && currentTimeline.notes.length > 0) {
        current.seek(from);
        startAt(from);
      } else {
        current.seek(from);
      }
    }

    function stepMeasure(delta: number) {
      const current = player();
      if (!current) return;
      seekToSeconds(stepSeconds(latest.current.timeline, current.position(), delta));
    }

    function backToStart() {
      const current = player();
      if (!current) return;
      const { timeline: currentTimeline, loop: range } = latest.current;
      seekToSeconds(backToStartSeconds(currentTimeline, current.position(), range));
    }

    function setSpeed(value: number) {
      setSpeedState(clampSpeed(value));
    }

    /** Relative change in 5 % steps; safe for key repeat (no stale reads). */
    function nudgeSpeed(steps: number) {
      setSpeedState((current) => stepSpeed(current, steps));
    }

    function setLoop(range: LoopRange | null) {
      setLoopState(normalizeLoop(latest.current.timeline, range));
    }

    /** Current playhead bar (live while playing). */
    const currentMeasure = () => playheadAt(latest.current.timeline, player()?.position() ?? latest.current.snapshot.position).measure;

    function toggleLoop() {
      const { loop: range, timeline: currentTimeline, sectionStarts: starts } = latest.current;
      if (range) { setLoop(null); return; }
      if (currentTimeline.measures.length === 0) return;
      const measure = currentMeasure();
      const last = Math.max(...currentTimeline.measures.map((item) => item.number));
      setLoop(loopToTurnOn(lastLoop.current, measure, defaultLoopRange(starts, last, measure)));
    }

    function setLoopEdge(edge: "start" | "end", measure?: number) {
      if (latest.current.timeline.measures.length === 0) return;
      setLoop(moveLoopEdge(latest.current.loop, edge, measure ?? currentMeasure()));
    }

    function skipRest() {
      const current = player();
      const { timeline: currentTimeline } = latest.current;
      if (!current) return;
      const target = nextNoteMeasure(currentTimeline, current.position());
      if (target) seekToSeconds(target.start);
    }

    const getLivePositionSeconds = () => player()?.position() ?? latest.current.snapshot.position;
    const getLivePlayhead = () => playheadAt(latest.current.timeline, getLivePositionSeconds());

    return {
      play, pause, toggle, stop, seekToSeconds, seekToMeasure, stepMeasure, backToStart, setSpeed, nudgeSpeed, setLoop,
      toggleLoop, setLoopEdge, skipRest, getLivePositionSeconds, getLivePlayhead,
      setCountIn: (enabled: boolean) => latest.current.setPreferences({ countIn: enabled }),
      setVolume: (value: number) => latest.current.setPreferences({ volume: Math.min(1, Math.max(0, value)), ...(value > 0 ? { muted: false } : {}) }),
      setMuted: (value: boolean) => latest.current.setPreferences({ muted: value }),
      setFollow: (value: boolean) => latest.current.setPreferences({ follow: value }),
      setMetronome: (value: boolean) => latest.current.setPreferences({ metronome: value }),
    };
  }, []);

  useMediaSession(snapshot.status, mediaTitle, controls);

  const status = snapshot.status;
  const playhead = useMemo(() => playheadAt(timeline, snapshot.position), [timeline, snapshot.position]);
  const first = useMemo(() => firstNoteMeasure(timeline)?.number ?? null, [timeline]);
  const nextNote = useMemo(() => nextNoteMeasure(timeline, snapshot.position)?.number ?? null, [timeline, snapshot.position]);
  const start = useMemo(() => resolveStartMeasure({
    timeline,
    position: snapshot.position,
    userSet,
    ended: snapshot.ended,
    loop,
    visibleMeasure: userSet ? null : visibleStartMeasure,
  }), [timeline, snapshot.position, snapshot.ended, userSet, loop, visibleStartMeasure]);
  const bars = useMemo(() => {
    const numbers = timeline.measures.map((measure) => measure.number);
    return numbers.length ? { first: Math.min(...numbers), last: Math.max(...numbers) } : { first: 1, last: 1 };
  }, [timeline]);

  return {
    status,
    playhead,
    playheadIsUserSet: userSet,
    positionSeconds: snapshot.position,
    durationSeconds: timeline.duration,
    ...controls,
    speed,
    loop,
    countIn,
    volume,
    muted,
    follow,
    metronome,
    nextNoteMeasure: nextNote,
    firstNoteMeasure: first,
    ended: snapshot.ended,
    countInBeat: snapshot.countInBeat,
    countInBeats: snapshot.countInBeats,
    error: snapshot.error,
    hasNotes: timeline.notes.length > 0,
    navigationId,
    firstMeasureNumber: bars.first,
    lastMeasureNumber: bars.last,
    startMeasure: timeline.notes.length > 0 ? start?.measure ?? null : null,
    startReason: timeline.notes.length > 0 ? start?.reason ?? null : null,
  };
}

/** Hardware media keys, Bluetooth remotes and lock-screen controls (F7). */
function useMediaSession(
  status: PlayerSnapshot["status"],
  title: string | null,
  controls: { play: () => void; pause: () => void; stepMeasure: (delta: number) => void; backToStart: () => void },
) {
  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!session) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", () => controls.play()],
      ["pause", () => controls.pause()],
      ["previoustrack", () => controls.stepMeasure(-1)],
      ["nexttrack", () => controls.stepMeasure(1)],
      ["seekbackward", () => controls.stepMeasure(-1)],
      ["seekforward", () => controls.stepMeasure(1)],
      ["stop", () => controls.backToStart()],
    ];
    for (const [action, handler] of handlers) {
      try { session.setActionHandler(action, handler); } catch { /* unsupported action */ }
    }
    return () => {
      for (const [action] of handlers) {
        try { session.setActionHandler(action, null); } catch { /* unsupported action */ }
      }
    };
  }, [controls]);

  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!session) return;
    session.playbackState = status === "playing" || status === "counting-in" ? "playing" : status === "paused" ? "paused" : "none";
  }, [status]);

  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : undefined;
    if (!session || typeof MediaMetadata === "undefined") return;
    session.metadata = title ? new MediaMetadata({ title, artist: "Note / line" }) : null;
  }, [title]);
}
