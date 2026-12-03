import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppHeader } from "./components/AppHeader";
import { EmptyState } from "./components/EmptyState";
import { FollowPill } from "./components/FollowPill";
import { ImportFeedback } from "./components/ImportFeedback";
import { ReaderToolbar } from "./components/ReaderToolbar";
import { ReadingKeySheet } from "./components/ReadingKeySheet";
import { ScorePaper } from "./components/ScorePaper";
import { TrackPicker } from "./components/TrackPicker";
import { shiftClickLoop } from "./audio/practice";
import { firstVisibleStartMeasure, useFollowPlayback, useReadingAnchor, useVisibleStartMeasure } from "./hooks/useFollowPlayback";
import { useKeyboardShortcuts } from "./hooks/useKeyboardShortcuts";
import { usePlayback } from "./hooks/usePlayback";
import type { PlaybackEngine } from "./hooks/usePlayback";
import { keepAwakeEnabled, loadPreferences, usePreferences } from "./hooks/usePreferences";
import { useReaderSettings } from "./hooks/useReaderSettings";
import { useSongImport } from "./hooks/useSongImport";
import { useTrackPickerState } from "./hooks/useTrackPickerState";
import { useWakeLock } from "./hooks/useWakeLock";
import type { ImportResult } from "./shared/model";
import type { PlaybackStatus, ScorePlaybackProps } from "./shared/playback-contract";
import {
  createReaderUrl, preferredReaderSettings, readPracticeLocation, readReaderLocation, setPreferredReaderDefaults,
  withPracticeParams, withoutPracticeParams,
} from "./shared/reader-location";
import { splitTrackName, trackHasLyrics } from "./shared/track-info";

const isActive = (status: PlaybackStatus) => status === "playing" || status === "counting-in" || status === "loading";

/**
 * Composition root. State lives in hooks:
 *  - usePreferences      remembered per-user settings (localStorage)
 *  - useReaderSettings   view settings + bar navigation requests (URL-backed)
 *  - useSongImport       the open song/part, imports, history (B4)
 *  - usePlayback         the single playhead + audio engine (PlaybackController)
 *  - useFollowPlayback   follow-scroll, "Back to bar N", reading anchor
 *  - useKeyboardShortcuts
 * One playhead is shared by the score, the transport, the bar field and the URL.
 *
 * URL state (RF11/RF12): the address bar carries what is on the page (song,
 * part, transpose, accidentals, lyrics) and the parked bar. Speed and loop
 * travel only in the explicit share link (`getShareUrl`), built from the live
 * playhead at the moment of sharing; a shared link's practice state is applied
 * once and then dropped from the address bar.
 */
export default function App() {
  const preferencesState = usePreferences();
  const { preferences, setPreferences } = preferencesState;
  const [initialLocation] = useState(() => {
    const stored = loadPreferences();
    setPreferredReaderDefaults({ zoom: stored.zoom, accidentalStyle: stored.accidentalStyle, showLyrics: stored.showLyrics });
    return readReaderLocation(new URL(window.location.href));
  });
  const [initialPractice] = useState(() => readPracticeLocation(new URL(window.location.href)));
  useEffect(() => {
    setPreferredReaderDefaults({ zoom: preferences.zoom, accidentalStyle: preferences.accidentalStyle, showLyrics: preferences.showLyrics });
  }, [preferences.zoom, preferences.accidentalStyle, preferences.showLyrics]);

  const reader = useReaderSettings(
    initialLocation.kind === "score" ? initialLocation.settings : preferredReaderSettings(),
    { onViewSettingsChange: setPreferences },
  );
  const trackPicker = useTrackPickerState();
  const songImport = useSongImport({ initialLocation, reader, trackPicker });
  const { document, loadState, isImporting } = songImport;
  const [helpOpen, setHelpOpen] = useState(false);
  const toggleHelp = useCallback(() => setHelpOpen((open) => !open), []);
  const hasLyrics = document ? trackHasLyrics(document.track) : false;
  const songKey = document ? `${document.song.id}` : null;
  const { transpose, zoom, showLyrics, accidentalStyle } = reader.settings;
  const layoutKey = document ? `${document.track.id}|${zoom}|${showLyrics ? 1 : 0}|${accidentalStyle}|${transpose}` : null;
  // RF5: the first bar of the top line while scrolled, so the Play label can name the bar Play will use.
  const visibleStartMeasure = useVisibleStartMeasure(document !== null, layoutKey);

  const playback = usePlayback({
    track: document?.track ?? null,
    songKey,
    transpose,
    preferences: preferencesState,
    initialSpeed: initialPractice.speed,
    getVisibleStartMeasure: firstVisibleStartMeasure,
    visibleStartMeasure,
    mediaTitle: document ? `${document.song.title} – ${splitTrackName(document.track.name).part}` : null,
  });
  const playing = isActive(playback.status);
  const latestPlayback = useRef(playback);
  latestPlayback.current = playback;

  // Practice state in a shared link (speed, loop) applies once, to the song that link opened,
  // then leaves the address bar: it is the sender's choice, not part of this page (RF12).
  const initialPracticeApplied = useRef(false);
  useEffect(() => {
    if (initialPracticeApplied.current || !document) return;
    initialPracticeApplied.current = true;
    if (initialLocation.kind === "score" && initialPractice.loop) playback.setLoop(initialPractice.loop);
    const current = new URL(window.location.href);
    const stripped = withoutPracticeParams(current);
    if (stripped.href !== current.href) window.history.replaceState(window.history.state, "", stripped);
  }, [document]);

  // Bar navigation requests (bar field, "First note", links, recents) move the playhead.
  const focusRequest = reader.focusRequest;
  const handledFocusRequest = useRef<number | null>(null);
  /** Links, recents and "First note" restore a bar; that is not a bar the user picked as a loop anchor. */
  const navigationFromRequest = useRef(false);
  useEffect(() => {
    if (!focusRequest || !document || handledFocusRequest.current === focusRequest.id) return;
    handledFocusRequest.current = focusRequest.id;
    navigationFromRequest.current = true;
    playback.seekToMeasure(focusRequest.measure);
  }, [focusRequest?.id, document]);

  // F9/RF11: the URL's `bar` mirrors the parked playhead, and the bar playback started from
  // (Replay, Play from a bar); it is not rewritten on every bar while playing.
  const desiredBar = playback.playheadIsUserSet ? playback.playhead.measure : null;
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (!document) return;
    const startedNow = playing && !wasPlaying.current;
    wasPlaying.current = playing;
    if (playing && !startedNow) return;
    if (reader.settings.bar !== desiredBar) reader.replaceSettings((settings) => ({ ...settings, bar: desiredBar }));
  }, [document, playing, desiredBar, reader.settings.bar]);

  // Leaving or hiding the page mid-play: save the live bar, so reloads and recents resume there (RF11).
  const latestDocument = useRef(document);
  latestDocument.current = document;
  useEffect(() => {
    const save = () => {
      const current = latestPlayback.current;
      if (!latestDocument.current || !isActive(current.status)) return;
      const measure = current.getLivePlayhead().measure;
      const url = new URL(window.location.href);
      if (!url.searchParams.has("song")) return;
      url.searchParams.set("bar", String(measure));
      window.history.replaceState(window.history.state, "", url);
      reader.replaceSettings((settings) => (settings.bar === measure ? settings : { ...settings, bar: measure }));
    };
    const onVisibility = () => { if (window.document.visibilityState === "hidden") save(); };
    window.addEventListener("pagehide", save);
    window.document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", save);
      window.document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Printing pauses playback (RF17): both Print buttons and Ctrl+P go through beforeprint.
  useEffect(() => {
    const onBeforePrint = () => latestPlayback.current.pause();
    window.addEventListener("beforeprint", onBeforePrint);
    return () => window.removeEventListener("beforeprint", onBeforePrint);
  }, []);

  /**
   * The link to share (RF11/RF12): this view at the *live* playhead (omitted when
   * untouched or at the first note) plus speed and loop. Built at share time.
   */
  const latestSettings = useRef(reader.settings);
  latestSettings.current = reader.settings;
  const getShareUrl = useCallback(() => {
    const doc = latestDocument.current;
    if (!doc) return window.location.href;
    const current = latestPlayback.current;
    const touched = current.playheadIsUserSet || current.status !== "stopped";
    const measure = current.getLivePlayhead().measure;
    const bar = touched && !current.ended && measure !== current.firstNoteMeasure ? measure : null;
    const url = createReaderUrl({
      currentUrl: new URL(window.location.href),
      sourceUrl: doc.song.sourceUrl,
      trackId: doc.track.id,
      settings: { ...latestSettings.current, bar },
    });
    return withPracticeParams(url, { speed: current.speed, loop: current.loop }).href;
  }, []);

  const follow = useFollowPlayback({
    playhead: playback.playhead,
    status: playback.status,
    follow: playback.follow,
    navigationId: playback.navigationId,
    enabled: document !== null,
  });
  useReadingAnchor({ layoutKey, songKey });

  // P opens the parts list with focus on the open part (RF21). Overlay tiers focus it
  // themselves (initialFocusRef); the docked sidebar mounts, then we focus it.
  const openPartsWithFocus = useCallback(() => {
    trackPicker.openParts();
    if (trackPicker.tier !== "expanded") return;
    window.requestAnimationFrame(() => {
      const selected = window.document.querySelector<HTMLElement>("#track-index .track-item[aria-current='true']")
        ?? window.document.querySelector<HTMLElement>("#track-index .track-item");
      selected?.focus({ preventScroll: true });
    });
  }, [trackPicker.openParts, trackPicker.tier]);

  useKeyboardShortcuts({
    playback,
    enabled: document !== null,
    characterKeys: preferences.shortcuts,
    onToggleHelp: toggleHelp,
    onCloseOverlays: () => {
      if (!helpOpen) return false;
      setHelpOpen(false);
      return true;
    },
    onOpenParts: openPartsWithFocus,
    onUserScroll: follow.detach,
    follow: { detached: follow.detached, returnToPlayhead: follow.returnToPlayhead },
  });

  useWakeLock(document !== null && (playing || keepAwakeEnabled(preferences)));

  // Score interaction: click = move playhead, double-click/Enter = play from here, shift-click = loop range.
  /**
   * RF2: shift-click loops from the last bar the user *picked* (plain click, bar
   * field, arrows while parked) — never from the moving playhead.
   */
  const loopAnchor = useRef<number | null>(null);
  useEffect(() => { loopAnchor.current = null; }, [songKey]);
  useEffect(() => {
    const fromRequest = navigationFromRequest.current;
    navigationFromRequest.current = false;
    if (fromRequest || !document || playing || !playback.playheadIsUserSet) return;
    loopAnchor.current = playback.playhead.measure;
  }, [playback.navigationId]);
  const onSelectMeasure = useCallback((measure: number, gesture: { activate: boolean; extend: boolean; focusOnly?: boolean }) => {
    const current = latestPlayback.current;
    if (gesture.focusOnly) return;
    if (gesture.extend) {
      const next = shiftClickLoop(current.loop, loopAnchor.current, measure);
      loopAnchor.current = next.anchor;
      current.setLoop(next.loop);
      return;
    }
    loopAnchor.current = measure;
    current.seekToMeasure(measure, { play: gesture.activate });
  }, []);
  const getLivePlayhead = useCallback(() => latestPlayback.current.getLivePlayhead(), []);

  const showPlayhead = playback.playheadIsUserSet || playback.status !== "stopped" || playback.ended;
  const { measure: playheadMeasure, fraction: playheadFraction } = playback.playhead;
  const scorePlayback = useMemo<ScorePlaybackProps>(() => ({
    playhead: document && showPlayhead ? { measure: playheadMeasure, fraction: playheadFraction } : null,
    isPlaying: playing,
    loop: playback.loop,
    onSelectMeasure,
    getLivePlayhead,
  }), [document, showPlayhead, playheadMeasure, playheadFraction, playing, playback.loop, onSelectMeasure, getLivePlayhead]);

  const announcement = usePlaybackAnnouncements(playback, document);

  const goHome = () => {
    playback.stop();
    songImport.goHome();
  };
  const fieldError = loadState.kind === "error" && loadState.source === "field"
    ? { message: loadState.message, ...(loadState.query ? { query: loadState.query } : {}) }
    : null;

  return (
    <div className="app-shell">
      <a className="skip-link" href="#score-page">Skip to score</a>
      {document && (
        // RF19: straight to the transport, past the header and every part.
        <a className="skip-link" href="#player" onClick={(event) => {
          const target = window.document.querySelector<HTMLElement>(".transport .transport-play:not(:disabled)")
            ?? window.document.querySelector<HTMLElement>(".transport button:not(:disabled)");
          if (!target) return;
          event.preventDefault();
          target.focus({ preventScroll: true });
        }}>Skip to player</a>
      )}
      <AppHeader
        song={document ? { title: document.song.title, artist: document.song.artist, partName: document.track.name, sourceUrl: document.song.sourceUrl } : null}
        urlInput={songImport.urlInput}
        onUrlInputChange={songImport.setUrlInput}
        onImport={songImport.submitUrl}
        isImporting={isImporting}
        onCancelImport={songImport.cancelImport}
        fieldError={fieldError}
        onHome={goHome}
        recents={songImport.recents}
        onOpenRecent={songImport.openRecent}
        getShareUrl={getShareUrl}
      />
      <ImportFeedback
        loadState={loadState}
        hasDocument={document !== null}
        announcement={songImport.announcement}
        onRetry={songImport.retry}
        onCancel={songImport.cancelImport}
        onDismiss={songImport.dismissError}
      />

      {!document && (
        <main className="home-main" aria-label="Start">
          <EmptyState
            urlInput={songImport.urlInput}
            onUrlInputChange={songImport.setUrlInput}
            onSubmit={songImport.submitUrl}
            loadState={loadState}
            onCancel={songImport.cancelImport}
            onRetry={songImport.retry}
            onOpenExample={(example) => songImport.openSong({ url: example.url, trackId: example.trackId, bar: example.bar })}
            recents={songImport.recents}
            onOpenRecent={songImport.openRecent}
            onRemoveRecent={songImport.removeRecent}
            onClearRecents={songImport.clearRecents}
            onOpenHelp={() => setHelpOpen(true)}
          />
        </main>
      )}

      {document && <div className="workspace">
        <TrackPicker
          tracks={document ? document.song.tracks : null}
          selectedTrackId={document ? document.track.id : null}
          pendingTrackId={songImport.pendingTrackId}
          picker={trackPicker}
          onSelect={songImport.selectTrack}
        />

        <main className="reader" aria-label="Score reader">
          {document && (
            <ReaderToolbar
              track={document.track}
              playback={playback}
              settings={reader.settings}
              onSettingsChange={reader.setSettings}
              hasLyrics={hasLyrics}
              onJumpToMeasure={reader.jumpToMeasure}
              helpOpen={helpOpen}
              onToggleHelp={toggleHelp}
              trackPicker={trackPicker}
              preferences={preferencesState}
              song={{ title: document.song.title, sourceUrl: document.song.sourceUrl }}
              getShareUrl={getShareUrl}
            />
          )}
          <ScorePaper
            document={document}
            settings={reader.settings}
            onSettingsChange={reader.setSettings}
            hasLyrics={hasLyrics}
            focusMeasure={null}
            playback={scorePlayback}
            empty={null}
          />
        </main>
      </div>}

      <ReadingKeySheet open={helpOpen} onClose={() => setHelpOpen(false)} track={document?.track ?? null} />
      {document && <FollowPill pill={follow.pill} onReturn={follow.returnToPlayhead} />}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
    </div>
  );
}

/**
 * S11: speak only meaningful moments — pause, seek (debounced), loop/speed
 * changes, end of part, part switches — never a running clock.
 * Whole-song imports are announced by useSongImport (ImportFeedback).
 */
function usePlaybackAnnouncements(playback: PlaybackEngine, document: ImportResult | null): string {
  const [message, setMessage] = useState("");
  const timer = useRef<number | null>(null);
  const say = useCallback((text: string, delay = 0) => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      // Re-announce identical text by toggling a trailing no-break space.
      setMessage((current) => (current === text ? `${text} ` : text));
    }, delay);
  }, []);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);

  const { status, ended, navigationId, loop, speed } = playback;
  const measure = playback.playhead.measure;
  const latest = useRef({ measure, status });
  latest.current = { measure, status };

  const previousStatus = useRef(status);
  useEffect(() => {
    const before = previousStatus.current;
    previousStatus.current = status;
    if (status === "paused" && before !== "paused" && isActive(before)) say(`Paused at bar ${latest.current.measure}.`);
    if (status === "stopped" && ended && isActive(before)) say("Reached the end of the part. Press Play to start again.");
  }, [status, ended, say]);

  const seenNavigation = useRef(navigationId);
  useEffect(() => {
    if (seenNavigation.current === navigationId) return;
    seenNavigation.current = navigationId;
    // Bar after a seek; debounced so holding an arrow key doesn't chatter.
    const timeout = window.setTimeout(() => {
      if (!isActive(latest.current.status)) say(`Bar ${latest.current.measure}.`);
    }, 450);
    return () => window.clearTimeout(timeout);
  }, [navigationId, say]);

  const loopKey = loop ? `${loop.start}-${loop.end}` : "";
  const previousLoop = useRef(loopKey);
  useEffect(() => {
    if (previousLoop.current === loopKey) return;
    previousLoop.current = loopKey;
    say(loop ? (loop.start === loop.end ? `Looping bar ${loop.start}.` : `Looping bars ${loop.start} to ${loop.end}.`) : "Loop off.", 150);
  }, [loopKey, say]);

  const previousSpeed = useRef(speed);
  useEffect(() => {
    if (previousSpeed.current === speed) return;
    previousSpeed.current = speed;
    say(`Speed ${Math.round(speed * 100)} percent.`, 400);
  }, [speed, say]);

  const part = document ? { song: document.song.id, track: document.track.id, name: splitTrackName(document.track.name).part, bars: document.track.measures.length } : null;
  const previousPart = useRef(part);
  useEffect(() => {
    const before = previousPart.current;
    previousPart.current = part;
    if (!part || !before || before.song !== part.song || before.track === part.track) return;
    const first = playback.firstNoteMeasure;
    say(`${part.name} loaded. ${part.bars} bars${first !== null ? `, first note in bar ${first}` : ", no notes"}. Still at bar ${latest.current.measure}.`, 300);
  }, [part?.song, part?.track, say]);

  return message;
}
