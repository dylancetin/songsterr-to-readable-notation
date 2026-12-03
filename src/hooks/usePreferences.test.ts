import { afterEach, describe, expect, test } from "bun:test";
import { DEFAULT_PREFERENCES, loadPreferences } from "./usePreferences";

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { store.set(key, value); },
  removeItem: (key: string) => { store.delete(key); },
};

afterEach(() => store.clear());

describe("stored preferences", () => {
  test("defaults when nothing is stored", () => {
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES).toMatchObject({ volume: 0.8, follow: true, countIn: true, speed: 1, shortcuts: true, keepAwake: null });
  });

  test("each field falls back on its own; valid values survive corrupt neighbours", () => {
    store.set("note-line:prefs:v1", JSON.stringify({ zoom: 125, speed: "fast", volume: "loud", accidentalStyle: "flats", countIn: false }));
    expect(loadPreferences()).toEqual({ ...DEFAULT_PREFERENCES, zoom: 125, accidentalStyle: "flats", countIn: false });
  });

  test("speed and visual sync clamp to the ranges the controls offer", () => {
    store.set("note-line:prefs:v1", JSON.stringify({ speed: 0.25, visualSyncMs: 1000 }));
    expect(loadPreferences()).toMatchObject({ speed: 0.4, visualSyncMs: 300 });
    store.set("note-line:prefs:v1", JSON.stringify({ speed: 0.87, visualSyncMs: -37 }));
    expect(loadPreferences()).toMatchObject({ speed: 0.85, visualSyncMs: -25 });
    expect(DEFAULT_PREFERENCES.visualSyncMs).toBe(0);
  });

  test("unreadable JSON returns defaults", () => {
    store.set("note-line:prefs:v1", "{oops");
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
  });
});
