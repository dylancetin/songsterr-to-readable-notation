import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { ScoreTrack } from "../shared/model";
import { preferredReaderSettings } from "../shared/reader-location";
import type { ReaderSettings } from "../shared/reader-location";

/** A request to move the playhead to a bar and bring it into view (bar field, "First note", links). */
export type FocusRequest = { measure: number; id: number };

type ReaderSettingsOptions = {
  /** Called after the *user* changes a view setting (not on URL restore), to remember it. */
  onViewSettingsChange?: (settings: Pick<ReaderSettings, "zoom" | "accidentalStyle" | "showLyrics">) => void;
};

/**
 * Reader settings (transpose, accidentals, zoom, lyrics, bar) plus bar
 * navigation requests.
 *
 * "Set the playhead" and "scroll to a bar" are separate concerns: this hook
 * only *requests* a bar (`focusRequest`); App turns it into a playhead move
 * (usePlayback) and the follow hook decides whether the page needs to scroll.
 * `settings.bar` mirrors the parked playhead for the URL (written by App).
 */
export function useReaderSettings(initialSettings: ReaderSettings, { onViewSettingsChange }: ReaderSettingsOptions = {}) {
  const [settings, setSettingsState] = useState<ReaderSettings>(initialSettings);
  const [measureInput, setMeasureInput] = useState(initialSettings.bar !== null ? String(initialSettings.bar) : "1");
  const [measureError, setMeasureError] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const requestId = useRef(0);
  const userChange = useRef(false);
  const onChangeRef = useRef(onViewSettingsChange);
  onChangeRef.current = onViewSettingsChange;

  /** User-facing setter (toolbar, settings sheet): changes are remembered as preferences. */
  const setSettings: Dispatch<SetStateAction<ReaderSettings>> = (action) => {
    userChange.current = true;
    setSettingsState(action);
  };

  const previousView = useRef(settings);
  useEffect(() => {
    const previous = previousView.current;
    previousView.current = settings;
    const viewChanged = previous.zoom !== settings.zoom || previous.accidentalStyle !== settings.accidentalStyle
      || previous.showLyrics !== settings.showLyrics;
    if (userChange.current && viewChanged) {
      onChangeRef.current?.({ zoom: settings.zoom, accidentalStyle: settings.accidentalStyle, showLyrics: settings.showLyrics });
    }
    userChange.current = false;
  }, [settings]);

  /** Move the playhead to `number` and reveal it. */
  function jumpToMeasure(number: number) {
    setMeasureInput(String(number));
    setMeasureError(null);
    setSettingsState((current) => (current.bar === number ? current : { ...current, bar: number }));
    setFocusRequest({ measure: number, id: ++requestId.current });
  }

  /** Clear any pending jump and point the bar field at the track's first bar. */
  function resetMeasurePosition(track: ScoreTrack) {
    setFocusRequest(null);
    setMeasureInput(String(track.measures[0]?.number ?? 1));
  }

  /** Apply settings restored from a URL, keeping the bar only if it exists in the track. */
  function restoreSettings(restored: ReaderSettings, track: ScoreTrack) {
    const bar = track.measures.find((measure) => measure.number === restored.bar)?.number ?? null;
    setSettingsState({ ...restored, bar });
    resetMeasurePosition(track);
    if (bar !== null) jumpToMeasure(bar);
  }

  /** Return to defaults (plus personal view preferences) when no song is open. */
  function resetReader() {
    setSettingsState(preferredReaderSettings());
    setFocusRequest(null);
    setMeasureInput("1");
  }

  function changeMeasureInput(value: string) {
    setMeasureInput(value);
    setMeasureError(null);
  }

  /**
   * Commit the bar field: out-of-range numbers clamp (999 → last bar, 0 → 1,
   * 12.5 → 12) instead of erroring; only non-numbers are rejected.
   */
  function submitMeasureJump(track: ScoreTrack) {
    const first = track.measures[0]?.number ?? 1;
    const last = track.measures.at(-1)?.number ?? first;
    const value = Number(measureInput.trim());
    if (measureInput.trim() === "" || !Number.isFinite(value)) {
      setMeasureError(`Enter a bar number from ${first} to ${last}.`);
      return;
    }
    const number = Math.min(last, Math.max(first, Math.trunc(value)));
    jumpToMeasure(number);
  }

  return {
    settings,
    setSettings,
    measureInput,
    changeMeasureInput,
    measureError,
    setMeasureError,
    /** Latest bar navigation request (id changes even when the bar repeats). */
    focusRequest,
    /** @deprecated Bar of the latest navigation request; use `focusRequest`. Score no longer scrolls on this. */
    focusMeasure: focusRequest?.measure ?? null,
    jumpToMeasure,
    resetMeasurePosition,
    restoreSettings,
    resetReader,
    submitMeasureJump,
    /** Internal setter that is *not* remembered as a preference (URL sync, restores). */
    replaceSettings: setSettingsState,
  };
}

export type ReaderState = ReturnType<typeof useReaderSettings>;
