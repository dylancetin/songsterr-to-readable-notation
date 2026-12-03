import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { clampSpeed } from "../audio/practice";

/**
 * Per-user preferences remembered in localStorage (F13, M6).
 *
 * Precedence when a song opens: URL parameter if present, otherwise the stored
 * preference, otherwise the default. Reader view settings (zoom, accidentals,
 * lyrics) feed into URL parsing through `setPreferredReaderDefaults` in
 * shared/reader-location.ts; playback settings are read by usePlayback.
 * Every field falls back independently, so one corrupt value never resets the rest.
 */
const STORAGE_KEY = "note-line:prefs:v1";

const preferencesSchema = z.object({
  accidentalStyle: z.enum(["sharps", "flats"]).catch("sharps"),
  zoom: z.union([z.literal(75), z.literal(100), z.literal(125), z.literal(150)]).catch(100),
  showLyrics: z.boolean().catch(true),
  /** 0..1 */
  volume: z.number().min(0).max(1).catch(0.8),
  muted: z.boolean().catch(false),
  /** Auto-scroll to keep the playing line in view. */
  follow: z.boolean().catch(true),
  /** One bar of clicks before playback starts. */
  countIn: z.boolean().catch(true),
  /** Click on every beat during playback. */
  metronome: z.boolean().catch(false),
  /** Playback speed multiplier (1 = written tempo), clamped to the one speed range (practice.ts). */
  speed: z.number().catch(1).transform(clampSpeed),
  /**
   * Visual sync (RS9): extra delay of the cursor, in ms, for outputs that
   * misreport their latency (Bluetooth). −100…+300 in 25 ms steps.
   */
  visualSyncMs: z.number().catch(0).transform((value) => Math.min(300, Math.max(-100, Math.round(value / 25) * 25))),
  /** Keep the screen awake while a score is open; null = automatic (on for touch devices). */
  keepAwake: z.boolean().nullable().catch(null),
  /** Single-key shortcuts (Space, K, L, F …) — can be turned off (WCAG 2.1.4). */
  shortcuts: z.boolean().catch(true),
});

export type Preferences = z.infer<typeof preferencesSchema>;
export const DEFAULT_PREFERENCES: Preferences = preferencesSchema.parse({});

export function loadPreferences(): Preferences {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
    const stored: unknown = raw ? JSON.parse(raw) : {};
    return preferencesSchema.parse(typeof stored === "object" && stored !== null ? stored : {});
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function savePreferences(preferences: Preferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Private mode or quota: preferences simply aren't remembered.
  }
}

/** Resolve `keepAwake: null` (automatic): on for coarse-pointer (touch) devices. */
export function keepAwakeEnabled(preferences: Preferences): boolean {
  if (preferences.keepAwake !== null) return preferences.keepAwake;
  return typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true;
}

export type PreferencesState = {
  preferences: Preferences;
  setPreferences: (patch: Partial<Preferences>) => void;
};

export function usePreferences(): PreferencesState {
  const [preferences, setState] = useState<Preferences>(loadPreferences);

  const setPreferences = useCallback((patch: Partial<Preferences>) => {
    setState((current) => {
      const next = preferencesSchema.parse({ ...current, ...patch });
      const changed = (Object.keys(next) as (keyof Preferences)[]).some((key) => next[key] !== current[key]);
      return changed ? next : current;
    });
  }, []);

  // Persist after commit (not inside the updater, which StrictMode may run twice).
  const [loaded] = useState(preferences);
  useEffect(() => {
    if (preferences !== loaded) savePreferences(preferences);
  }, [preferences, loaded]);

  // Another tab changed preferences.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) setState(loadPreferences());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return { preferences, setPreferences };
}
