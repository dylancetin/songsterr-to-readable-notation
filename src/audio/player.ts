import { createNoiseBuffer, soundClick, soundNote } from "./synth";
import type { AudioVoice } from "./synth";
import type { PlaybackNote, PlaybackTimeline } from "./timeline";

/**
 * Look-ahead Web Audio scheduler for one part.
 *
 * Playback is a queue of *spans* laid end to end on the audio clock:
 *   [count-in clicks] → [score from A to B] → [loop start to loop end] → …
 * The 25 ms timer schedules every note/click whose audio time falls inside a
 * short horizon, and appends the next loop span before the current one ends,
 * so loops are gapless. Score positions are always in *score seconds* (speed
 * 1); speed only stretches the mapping to audio time.
 *
 * One ScorePlayer lives for the whole session: switching parts swaps the
 * timeline (`setTimeline`) and keeps the AudioContext (iOS unlocks it once).
 */

export type PlayerStatus = "stopped" | "loading" | "counting-in" | "playing" | "paused";

export type PlayerSnapshot = {
  status: PlayerStatus;
  /** Score seconds. During a count-in: where the music will start. */
  position: number;
  /** The last run reached the end of the part (not stopped by the user). */
  ended: boolean;
  /** 1-based count-in beat while counting in, else null. */
  countInBeat: number | null;
  countInBeats: number | null;
  error: string | null;
};

/** Everything the scheduler needs from an audio implementation (faked in tests). */
export type AudioBackend = {
  now: () => number;
  running: () => boolean;
  resume: () => Promise<void>;
  playNote: (note: PlaybackNote, when: number, duration: number, transpose: number) => AudioVoice;
  playClick: (when: number, accent: boolean) => AudioVoice;
  setGain: (gain: number) => void;
  close: () => void;
  /**
   * Seconds between the audio clock (`now`) and the sound reaching the ear:
   * output + base latency. Bluetooth / Android outputs report 150–250 ms.
   * Optional (0 when absent).
   */
  latency?: () => number;
};

export function createWebAudioBackend(): AudioBackend {
  const context = new AudioContext({ latencyHint: "interactive" });
  const output = context.createGain();
  const clickOutput = context.createGain();
  const compressor = context.createDynamicsCompressor();
  output.connect(compressor);
  clickOutput.gain.value = 0.9;
  clickOutput.connect(output);
  compressor.connect(context.destination);
  const noise = createNoiseBuffer(context);
  return {
    now: () => context.currentTime,
    running: () => context.state === "running",
    resume: () => context.resume(),
    playNote: (note, when, duration, transpose) => soundNote({ context, output, noise, note, when, duration, transpose }),
    playClick: (when, accent) => soundClick({ context, output: clickOutput, when, accent }),
    setGain: (gain) => output.gain.setTargetAtTime(gain, context.currentTime, 0.015),
    close: () => { void context.close().catch(() => {}); },
    latency: () => {
      const total = (Number.isFinite(context.outputLatency) ? context.outputLatency : 0) + (Number.isFinite(context.baseLatency) ? context.baseLatency : 0);
      return Math.min(0.5, Math.max(0, total));
    },
  };
}

type CountInSpan = { kind: "count-in"; audioStart: number; beats: number; beatSeconds: number; nextBeat: number };
type ScoreSpan = { kind: "score"; audioStart: number; from: number; to: number; nextNote: number; nextClick: number };
type Span = CountInSpan | ScoreSpan;

const LOOKAHEAD = 0.2;
const START_DELAY = 0.06;
const TICK_MS = 25;
const PUBLISH_EVERY = 0.05;
const EMPTY_TIMELINE: PlaybackTimeline = { notes: [], measures: [], clicks: [], duration: 0 };

export type PlayOptions = {
  /** Score seconds to start from. */
  from: number;
  /** One bar of clicks before the music. */
  countIn?: { beats: number; beatSeconds: number } | null;
};

export type PlayerOptions = {
  createBackend?: () => AudioBackend;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

export class ScorePlayer {
  private backend: AudioBackend | null = null;
  private timeline: PlaybackTimeline = EMPTY_TIMELINE;
  private snapshot: PlayerSnapshot = { status: "stopped", position: 0, ended: false, countInBeat: null, countInBeats: null, error: null };
  private spans: Span[] = [];
  private voices: { voice: AudioVoice; end: number }[] = [];
  private timer: unknown = null;
  private generation = 0;
  private transpose = 0;
  private speed = 1;
  private volume = 0.8;
  private muted = false;
  private metronome = false;
  private loop: { start: number; end: number } | null = null;
  /** User correction for devices that misreport latency (seconds; + = cursor later). */
  private visualOffset = 0;
  private readonly createBackend: () => AudioBackend;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private onChange: (snapshot: PlayerSnapshot) => void, options: PlayerOptions = {}) {
    this.createBackend = options.createBackend ?? createWebAudioBackend;
    this.setTimer = options.setTimer ?? ((callback, ms) => window.setInterval(callback, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => window.clearInterval(handle as number));
  }

  getSnapshot(): PlayerSnapshot {
    return this.snapshot;
  }

  private publish(patch: Partial<PlayerSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.onChange(this.snapshot);
  }

  private get active(): boolean {
    return this.snapshot.status === "playing" || this.snapshot.status === "counting-in";
  }

  /**
   * How far the sound you *hear* trails the audio clock (RS9): the output
   * latency the device reports plus the user's visual-sync correction.
   */
  private lag(): number {
    return Math.max(0, (this.backend?.latency?.() ?? 0) + this.visualOffset);
  }

  /** Score position at audio time `time`, clamped to the span it falls in. */
  private positionAt(time: number): number {
    const span = this.currentSpan(time);
    if (!span) return this.snapshot.position;
    if (span.kind === "count-in") return this.firstScoreSpan()?.from ?? this.snapshot.position;
    return Math.min(span.to, Math.max(span.from, span.from + (time - span.audioStart) * this.speed));
  }

  /**
   * Live score position of what is being *heard* (reads the audio clock; use in
   * rAF loops). Compensated for output latency so the cursor matches the sound.
   */
  position(): number {
    if (!this.active || !this.backend) return this.snapshot.position;
    return this.positionAt(this.backend.now() - this.lag());
  }

  /** Score position the scheduler is rendering now (restarts continue from here, without repeating audio). */
  private audioPosition(): number {
    if (!this.active || !this.backend) return this.snapshot.position;
    return this.positionAt(this.backend.now());
  }

  /** Visual sync correction in seconds (−0.1…+0.3). */
  setVisualOffset(seconds: number) {
    this.visualOffset = Number.isFinite(seconds) ? Math.min(0.3, Math.max(-0.1, seconds)) : 0;
  }

  setTimeline(timeline: PlaybackTimeline, position = 0) {
    const resume = this.active || this.snapshot.status === "loading";
    this.generation++;
    this.clearSound();
    this.timeline = timeline;
    const clamped = Math.min(timeline.duration, Math.max(0, position));
    if (resume && this.backend && timeline.notes.length > 0 && clamped < timeline.duration) this.begin(clamped, null);
    else this.publish({ status: resume ? "paused" : this.snapshot.status === "stopped" ? "stopped" : "paused", position: clamped, ended: false, countInBeat: null, countInBeats: null });
  }

  async play({ from, countIn = null }: PlayOptions): Promise<void> {
    if (this.active || this.snapshot.status === "loading" || this.timeline.notes.length === 0) return;
    const generation = ++this.generation;
    const position = Math.min(this.timeline.duration, Math.max(0, from));
    this.publish({ status: "loading", position, ended: false, error: null, countInBeat: null, countInBeats: null });
    try {
      if (!this.backend) {
        this.backend = this.createBackend();
        this.backend.setGain(this.muted ? 0 : this.volume);
      }
      await this.backend.resume();
      if (generation !== this.generation) return;
      if (!this.backend.running()) throw new Error("Audio did not start.");
      this.begin(position, countIn);
    } catch {
      if (generation !== this.generation) return;
      this.clearSound();
      this.publish({ status: "paused", position, error: "Sound could not start. Press Play to try again." });
    }
  }

  private begin(position: number, countIn: PlayOptions["countIn"]) {
    const backend = this.backend;
    if (!backend) return;
    this.clearSound();
    let audioStart = backend.now() + START_DELAY;
    this.spans = [];
    if (countIn && countIn.beats > 0) {
      this.spans.push({ kind: "count-in", audioStart, beats: countIn.beats, beatSeconds: countIn.beatSeconds, nextBeat: 0 });
      audioStart += countIn.beats * countIn.beatSeconds;
    }
    const to = this.loop && position < this.loop.end - 1e-6 ? this.loop.end : this.timeline.duration;
    this.spans.push(this.scoreSpan(audioStart, position, to));
    this.publish(countIn && countIn.beats > 0
      ? { status: "counting-in", position, countInBeat: 1, countInBeats: countIn.beats, ended: false }
      : { status: "playing", position, countInBeat: null, countInBeats: null, ended: false });
    this.tick();
    this.timer = this.setTimer(() => this.tick(), TICK_MS);
  }

  private scoreSpan(audioStart: number, from: number, to: number): ScoreSpan {
    const notes = this.timeline.notes;
    let nextNote = 0;
    // Skip notes that end before `from` (notes are sorted by start).
    while (nextNote < notes.length && (notes[nextNote]?.start ?? 0) + (notes[nextNote]?.duration ?? 0) <= from + 1e-6 && (notes[nextNote]?.start ?? 0) < from) nextNote++;
    let nextClick = 0;
    while (nextClick < this.timeline.clicks.length && (this.timeline.clicks[nextClick]?.time ?? 0) < from - 1e-6) nextClick++;
    return { kind: "score", audioStart, from, to, nextNote, nextClick };
  }

  private spanEnd(span: Span): number {
    return span.kind === "count-in"
      ? span.audioStart + span.beats * span.beatSeconds
      : span.audioStart + (span.to - span.from) / this.speed;
  }

  private currentSpan(now: number): Span | undefined {
    let current = this.spans[0];
    for (const span of this.spans) {
      if (span.audioStart <= now) current = span;
      else break;
    }
    return current;
  }

  private firstScoreSpan(): ScoreSpan | undefined {
    return this.spans.find((span): span is ScoreSpan => span.kind === "score");
  }

  /** Advance the scheduler. Public for tests; normally driven by the timer. */
  tick() {
    const backend = this.backend;
    if (!backend || !this.active) return;
    if (!backend.running()) {
      this.pause();
      return;
    }
    const now = backend.now();
    const horizon = now + LOOKAHEAD;

    // Keep the loop going: append the next lap before the last span runs out.
    for (let guard = 0; guard < 8; guard++) {
      const last = this.spans.at(-1);
      if (!last || last.kind !== "score" || !this.loop || this.spanEnd(last) > horizon) break;
      if (last.to < this.loop.end - 1e-6 || this.loop.end - this.loop.start < 0.05) break;
      this.spans.push(this.scoreSpan(this.spanEnd(last), this.loop.start, this.loop.end));
    }

    for (const span of this.spans) {
      if (span.audioStart > horizon) break;
      if (span.kind === "count-in") this.scheduleCountIn(backend, span, now, horizon);
      else this.scheduleScore(backend, span, now, horizon);
    }

    // Drop finished spans (keep the current one).
    while (this.spans.length > 1 && (this.spans[1]?.audioStart ?? Infinity) <= now) this.spans.shift();
    this.voices = this.voices.filter(({ end }) => end > now);

    const current = this.spans[0];
    if (!current) return;
    if (current.kind === "score" && now >= this.spanEnd(current) && this.spans.length === 1) {
      this.finish(current.to);
      return;
    }
    if (current.kind === "count-in") {
      const beat = Math.min(current.beats, Math.floor((now - current.audioStart) / current.beatSeconds) + 1);
      if (now < current.audioStart) return;
      if (beat !== this.snapshot.countInBeat || this.snapshot.status !== "counting-in") this.publish({ status: "counting-in", countInBeat: Math.max(1, beat) });
      return;
    }
    // Publish what is heard, not what is being rendered (RS9).
    const position = this.positionAt(now - this.lag());
    if (this.snapshot.status !== "playing" || Math.abs(position - this.snapshot.position) >= PUBLISH_EVERY) {
      this.publish({ status: "playing", position, countInBeat: null, countInBeats: null });
    }
  }

  private scheduleCountIn(backend: AudioBackend, span: CountInSpan, now: number, horizon: number) {
    while (span.nextBeat < span.beats) {
      const when = span.audioStart + span.nextBeat * span.beatSeconds;
      if (when > horizon) break;
      if (when >= now - 0.01) this.voices.push({ voice: backend.playClick(Math.max(now, when), span.nextBeat === 0), end: when + 0.1 });
      span.nextBeat++;
    }
  }

  private scheduleScore(backend: AudioBackend, span: ScoreSpan, now: number, horizon: number) {
    const { notes, clicks } = this.timeline;
    const audioAt = (position: number) => span.audioStart + (position - span.from) / this.speed;
    while (span.nextNote < notes.length) {
      const note = notes[span.nextNote];
      if (!note || note.start >= span.to - 1e-6) { span.nextNote = notes.length; break; }
      const onset = Math.max(span.from, note.start);
      if (audioAt(onset) > horizon) break;
      span.nextNote++;
      const end = Math.min(span.to, note.start + note.duration);
      if (end <= onset + 1e-6) continue;
      const when = Math.max(now, audioAt(onset));
      const duration = (end - onset) / this.speed;
      this.voices.push({ voice: backend.playNote(note, when, duration, this.transpose), end: when + duration + 0.1 });
    }
    if (!this.metronome) {
      while (span.nextClick < clicks.length && audioAt(clicks[span.nextClick]?.time ?? Infinity) <= horizon) span.nextClick++;
      return;
    }
    while (span.nextClick < clicks.length) {
      const click = clicks[span.nextClick];
      if (!click || click.time >= span.to - 1e-6) { span.nextClick = clicks.length; break; }
      const when = audioAt(click.time);
      if (when > horizon) break;
      span.nextClick++;
      if (when >= now - 0.01) this.voices.push({ voice: backend.playClick(Math.max(now, when), click.accent), end: when + 0.1 });
    }
  }

  private finish(position: number) {
    this.generation++;
    this.clearSound();
    this.publish({ status: "stopped", position, ended: true, countInBeat: null, countInBeats: null });
  }

  private clearSound() {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.voices.forEach(({ voice }) => voice.stop());
    this.voices = [];
    this.spans = [];
  }

  pause() {
    const position = this.position();
    this.generation++;
    this.clearSound();
    this.publish({ status: "paused", position, countInBeat: null, countInBeats: null });
  }

  /** Stop and park at `position` (default: the beginning). */
  stop(position = 0) {
    this.generation++;
    this.clearSound();
    this.publish({ status: "stopped", position: Math.min(this.timeline.duration, Math.max(0, position)), ended: false, countInBeat: null, countInBeats: null });
  }

  /** Move to `position`; keeps playing (without a count-in) if playing. */
  seek(position: number) {
    const clamped = Math.min(this.timeline.duration, Math.max(0, position));
    if (this.active && this.backend) {
      this.generation++;
      if (clamped >= this.timeline.duration) this.finish(clamped);
      else this.begin(clamped, null);
      return;
    }
    if (this.snapshot.status === "loading") this.generation++;
    this.publish({
      status: this.snapshot.status === "stopped" ? "stopped" : "paused",
      position: clamped, ended: false, countInBeat: null, countInBeats: null,
    });
  }

  private restartInPlace() {
    if (!this.active || !this.backend) return;
    if (this.snapshot.status === "counting-in") return; // takes effect when the music starts
    const position = this.audioPosition();
    this.generation++;
    this.begin(this.loop && position >= this.loop.end - 1e-6 ? this.loop.start : position, null);
  }

  setSpeed(speed: number) {
    if (this.speed === speed) return;
    if (this.active && this.snapshot.status === "playing") {
      const position = this.audioPosition();
      this.speed = speed;
      this.generation++;
      this.begin(position, null);
    } else {
      this.speed = speed;
    }
  }

  setTranspose(transpose: number) {
    if (this.transpose === transpose) return;
    this.transpose = transpose;
    this.restartInPlace();
  }

  /** Loop range in score seconds, or null. */
  setLoop(loop: { start: number; end: number } | null) {
    const same = loop === this.loop || (loop && this.loop && Math.abs(loop.start - this.loop.start) < 1e-6 && Math.abs(loop.end - this.loop.end) < 1e-6);
    if (same) return;
    this.loop = loop && loop.end - loop.start > 0.05 ? loop : null;
    if (this.snapshot.status === "playing") {
      const position = this.audioPosition();
      this.generation++;
      const outside = this.loop && (position >= this.loop.end - 1e-6 || position < this.loop.start - 1e-6);
      this.begin(outside && this.loop ? this.loop.start : position, null);
    }
  }

  setMetronome(enabled: boolean) {
    this.metronome = enabled;
  }

  setVolume(volume: number) {
    this.volume = Math.min(1, Math.max(0, volume));
    this.backend?.setGain(this.muted ? 0 : this.volume);
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    this.backend?.setGain(this.muted ? 0 : this.volume);
  }

  dispose() {
    this.generation++;
    this.clearSound();
    this.backend?.close();
    this.backend = null;
  }
}
