import { describe, expect, test } from "bun:test";
import { ScorePlayer } from "./player";
import type { AudioBackend, PlayerSnapshot } from "./player";
import type { PlaybackTimeline } from "./timeline";

type Event = { type: "note" | "click"; when: number; duration?: number; midi?: number; accent?: boolean };

function fakeBackend() {
  const state = { now: 0, events: [] as Event[], gain: 1, latency: 0 };
  const backend: AudioBackend = {
    now: () => state.now,
    running: () => true,
    resume: async () => {},
    playNote: (note, when, duration) => { state.events.push({ type: "note", when, duration, midi: note.midi }); return { stop: () => {} }; },
    playClick: (when, accent) => { state.events.push({ type: "click", when, accent }); return { stop: () => {} }; },
    setGain: (gain) => { state.gain = gain; },
    close: () => {},
    latency: () => state.latency,
  };
  return { state, backend };
}

/** Four 2-second bars with one note at the start of each. */
const timeline: PlaybackTimeline = {
  notes: [0, 2, 4, 6].map((start, index) => ({ kind: "pitch" as const, midi: 60 + index, start, duration: 1 })),
  measures: [0, 2, 4, 6].map((start, index) => ({ number: index + 1, index, pass: 1, start, duration: 2, pulses: 4, hasOnset: true, sounding: true })),
  clicks: [0, 2, 4, 6].flatMap((start) => [0, 0.5, 1, 1.5].map((offset, pulse) => ({ time: start + offset, accent: pulse === 0 }))),
  duration: 8,
};

function setup() {
  const { state, backend } = fakeBackend();
  const snapshots: PlayerSnapshot[] = [];
  const player = new ScorePlayer((snapshot) => snapshots.push(snapshot), {
    createBackend: () => backend,
    setTimer: () => 1,
    clearTimer: () => {},
  });
  player.setTimeline(timeline, 0);
  /** Advance the fake clock in scheduler-sized steps. */
  const run = (until: number) => {
    while (state.now < until - 1e-9) {
      state.now = Math.min(until, state.now + 0.025);
      player.tick();
    }
  };
  return { state, player, snapshots, run, last: () => snapshots.at(-1)! };
}

const notes = (events: Event[]) => events.filter((event) => event.type === "note");
const clicks = (events: Event[]) => events.filter((event) => event.type === "click");

describe("scheduler", () => {
  test("plays from a position, publishes progress, and ends on the last bar", async () => {
    const { state, player, run, last } = setup();
    await player.play({ from: 4 });
    expect(last().status).toBe("playing");
    run(1.5);
    expect(player.position()).toBeCloseTo(5.44, 5);
    expect(Math.abs(last().position - 5.44)).toBeLessThan(0.06);
    run(5);
    expect(notes(state.events).map((event) => event.midi)).toEqual([62, 63]);
    expect(last()).toMatchObject({ status: "stopped", ended: true, position: 8 });
  });

  test("count-in plays one bar of accented clicks before the music", async () => {
    const { state, player, run, last } = setup();
    await player.play({ from: 2, countIn: { beats: 4, beatSeconds: 0.5 } });
    expect(last()).toMatchObject({ status: "counting-in", position: 2, countInBeat: 1, countInBeats: 4 });
    run(1.2);
    expect(last().countInBeat).toBe(3);
    run(2.2);
    expect(last().status).toBe("playing");
    const countClicks = clicks(state.events);
    expect(countClicks.map((event) => event.accent)).toEqual([true, false, false, false]);
    expect(countClicks[1]!.when - countClicks[0]!.when).toBeCloseTo(0.5);
    const firstNote = notes(state.events)[0]!;
    expect(firstNote.midi).toBe(61);
    expect(firstNote.when - countClicks[0]!.when).toBeCloseTo(2);
  });

  test("half speed stretches notes and the clock", async () => {
    const { state, player, run, last } = setup();
    player.setSpeed(0.5);
    await player.play({ from: 0 });
    run(2.06);
    expect(last().position).toBeCloseTo(1, 1);
    expect(notes(state.events)[0]!.duration).toBeCloseTo(2);
  });

  test("loops gaplessly between bar boundaries", async () => {
    const { state, player, run, last } = setup();
    player.setLoop({ start: 2, end: 6 });
    await player.play({ from: 2 });
    run(10);
    const played = notes(state.events);
    expect(played.slice(0, 6).map((event) => event.midi)).toEqual([61, 62, 61, 62, 61, 62]);
    // Lap n starts exactly 4 s after lap n-1.
    expect(played[2]!.when - played[0]!.when).toBeCloseTo(4);
    expect(last().status).toBe("playing");
    expect(last().position).toBeGreaterThanOrEqual(2);
    expect(last().position).toBeLessThan(6);
  });

  test("starting before the loop plays into it and then loops", async () => {
    const { state, player, run } = setup();
    player.setLoop({ start: 4, end: 6 });
    await player.play({ from: 0 });
    run(8.1);
    expect(notes(state.events).map((event) => event.midi)).toEqual([60, 61, 62, 62, 62]);
  });

  test("metronome clicks follow the bar pulses with an accent on beat one", async () => {
    const { state, player, run } = setup();
    player.setMetronome(true);
    await player.play({ from: 0 });
    run(2.1);
    expect(clicks(state.events).slice(0, 5).map((event) => event.accent)).toEqual([true, false, false, false, true]);
  });

  test("seek while playing keeps playing without a count-in; seek while paused parks", async () => {
    const { player, run, last } = setup();
    await player.play({ from: 0 });
    run(0.5);
    player.seek(6);
    expect(last()).toMatchObject({ status: "playing", position: 6 });
    player.pause();
    expect(last().status).toBe("paused");
    player.seek(2);
    expect(last()).toMatchObject({ status: "paused", position: 2 });
  });

  test("switching timelines while playing resumes at the mapped position", async () => {
    const { player, run, last } = setup();
    await player.play({ from: 0 });
    run(1);
    player.setTimeline({ ...timeline, notes: timeline.notes.map((item) => ({ ...item, midi: item.midi + 12 })) }, 3);
    expect(last()).toMatchObject({ status: "playing", position: 3 });
  });

  test("mute and volume drive the output gain", async () => {
    const { state, player } = setup();
    await player.play({ from: 0 });
    player.setVolume(0.5);
    expect(state.gain).toBe(0.5);
    player.setMuted(true);
    expect(state.gain).toBe(0);
    player.setMuted(false);
    expect(state.gain).toBe(0.5);
  });

  test("the cursor trails the audio clock by the output latency (RS9)", async () => {
    const { state, player, run, last } = setup();
    state.latency = 0.2;
    await player.play({ from: 0 });
    run(1.06); // 1 s of music rendered after the 60 ms start delay
    expect(player.position()).toBeCloseTo(0.8, 5);
    expect(Math.abs(last().position - 0.8)).toBeLessThan(0.06);
    // Notes are still scheduled on the audio clock.
    expect(notes(state.events)[0]!.when).toBeCloseTo(0.06);
    // Before the sound is heard, the cursor holds at the start position, not before it.
    player.seek(4);
    expect(player.position()).toBe(4);
  });

  test("the visual sync preference shifts the cursor further and is clamped", async () => {
    const { state, player, run } = setup();
    state.latency = 0.05;
    player.setVisualOffset(0.1);
    await player.play({ from: 0 });
    run(1.06);
    expect(player.position()).toBeCloseTo(0.85, 5);
    player.setVisualOffset(-1); // clamps to −0.1 → total lag 0 (never negative)
    expect(player.position()).toBeCloseTo(1, 5);
  });

  test("a speed change mid-play continues from the rendered position, without repeating audio", async () => {
    const { state, player, run } = setup();
    state.latency = 0.2;
    await player.play({ from: 0 });
    run(1.56); // rendered 1.5 s, heard 1.3 s
    player.setSpeed(0.5);
    run(5);
    const played = notes(state.events);
    // Bar 1's note is not played twice.
    expect(played.filter((event) => event.midi === 60)).toHaveLength(1);
    expect(played.map((event) => event.midi).slice(0, 2)).toEqual([60, 61]);
  });

  test("pause parks on what was heard", async () => {
    const { state, player, run, last } = setup();
    state.latency = 0.2;
    await player.play({ from: 0 });
    run(2.06);
    player.pause();
    expect(last().position).toBeCloseTo(1.8, 5);
  });
});
