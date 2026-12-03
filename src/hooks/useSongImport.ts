import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { importResultSchema } from "../shared/model";
import type { ImportResult, TrackSummary } from "../shared/model";
import {
  createReaderUrl, parseSongLink, preferredReaderSettings, readReaderLocation, readSharedSongLink,
} from "../shared/reader-location";
import type { ReaderLocation, ReaderSettings, ScoreReaderLocation, SourceUrl } from "../shared/reader-location";
import { splitTrackName } from "../shared/track-info";
import { useRecentSongs } from "./useRecentSongs";
import type { RecentSong } from "./useRecentSongs";
import type { ReaderState } from "./useReaderSettings";
import type { TrackPickerState } from "./useTrackPickerState";

const apiErrorSchema = z.object({ error: z.string().min(1) });

export const APP_NAME = "Note/line";
export const DEFAULT_DOCUMENT_TITLE = `${APP_NAME} · Read any song as letter notes`;

export type ImportIntent =
  | { kind: "song"; url: SourceUrl }
  | { kind: "track"; url: string; partId: TrackSummary["id"]; name: string }
  /**
   * Open a reader location (page URL on load, back/forward, an example or a
   * recent song). `userInitiated` pushes a history entry, moves focus to the
   * page and announces the song once it opens.
   */
  | { kind: "restore"; location: ScoreReaderLocation; userInitiated?: boolean };

export type ImportFailure = {
  /** Human sentence shown to the user. */
  message: string;
  /** The technical reason (server message / HTTP status), for bug reports. */
  detail: string | null;
  /** The request to repeat, or null when repeating cannot help. */
  retry: ImportIntent | null;
  /** "field" = the typed link is invalid; "request" = the import itself failed. */
  source: "field" | "request";
  /** For "field" errors on plain text: what the user typed, to offer a Songsterr search. */
  query?: string;
  /** The failure was a lost connection (auto-retried once when back online). */
  offline?: boolean;
};

export type LoadState =
  | { kind: "idle" }
  | { kind: "loading"; request: ImportIntent }
  | ({ kind: "error" } & ImportFailure);

type SongImportOptions = {
  /** Location parsed from the page URL on first render. */
  initialLocation: ReaderLocation;
  reader: ReaderState;
  trackPicker: TrackPickerState;
};

/** Map a failed /api/import response to human copy and decide whether retrying can help. */
export function describeImportFailure(status: number, serverMessage: string | null, request: ImportIntent): ImportFailure {
  // The server message often already names the upstream status ("… (HTTP 404)."); don't repeat it (RF20).
  const detail = serverMessage
    ? /\bHTTP \d{3}\b/.test(serverMessage) ? serverMessage : `${serverMessage} (HTTP ${status})`
    : `HTTP ${status}`;
  const text = serverMessage ?? "";
  const fail = (message: string, retryable: boolean): ImportFailure => ({
    message, detail, retry: retryable ? request : null, source: "request",
  });
  const isPart = request.kind === "track";

  if (status === 404 || /\bHTTP 404\b/.test(text)) {
    return fail(isPart ? "That part couldn't be found on Songsterr. Pick another part." : "Songsterr has no song at that link. Check the address and try another link.", false);
  }
  if (/song ID/i.test(text)) return fail("That Songsterr link isn't a song page. Open a song and copy its address.", false);
  if (/part (is unavailable|is not present)|different part/i.test(text)) {
    return fail("That part couldn't be loaded. Pick another part.", false);
  }
  if (/HTTPS (Songsterr )?URL|songsterr\.com or www/i.test(text)) {
    return fail("Only links to songsterr.com songs can be opened. Copy the song's address from Songsterr again.", false);
  }
  if (/import limit/i.test(text)) return fail("This song is too large to open here. Try another song.", false);
  if (/\bHTTP 40[13]\b/.test(text)) {
    return fail("Songsterr declined to share this song right now. You can still open it on songsterr.com.", false);
  }
  if (/\bHTTP 429\b/.test(text) || status === 429) {
    return fail("Songsterr is busy right now. Wait a minute, then try again.", true);
  }
  if (status === 504 || /timed out/i.test(text)) return fail("Songsterr didn't respond in time.", true);
  if (/could not be reached/i.test(text)) return fail("Songsterr couldn't be reached right now.", true);
  if (status >= 500) {
    return fail(isPart ? "That part came back unreadable." : "Songsterr sent something we couldn't read.", true);
  }
  return fail(isPart ? "That part couldn't be loaded. Pick another part." : "That link couldn't be opened. Check the address and try again.", false);
}

function songTitle(result: ImportResult) {
  return `${result.song.title} – ${splitTrackName(result.track.name).part}`;
}

/**
 * Owns the imported song document, the import request lifecycle, the URL
 * field value, recent songs, and keeping the browser URL/history and the
 * document title in sync with the reader.
 */
export function useSongImport({ initialLocation, reader, trackPicker }: SongImportOptions) {
  const [urlInput, setUrlInputState] = useState(initialLocation.kind === "score" ? initialLocation.url : "");
  const [document, setDocument] = useState<ImportResult | null>(null);
  const [loadState, setLoadState] = useState<LoadState>({ kind: "idle" });
  /** Polite screen-reader announcement for whole-song imports. */
  const [announcement, setAnnouncement] = useState("");
  const activeRequest = useRef<AbortController | null>(null);
  const urlHistoryMode = useRef<"push" | "replace">("replace");
  const focusAfterOpen = useRef(false);
  const rememberedSong = useRef<string | null>(null);
  const autoRetried = useRef(false);
  const readerSettings = reader.settings;
  const recentSongs = useRecentSongs();

  useEffect(() => {
    const current = new URL(window.location.href);
    const shared = initialLocation.kind === "empty" ? readSharedSongLink(current) : null;
    if (shared) {
      // A link shared into the app (Android share sheet / ?url= / ?text=): open it.
      for (const key of ["url", "text", "title"]) current.searchParams.delete(key);
      window.history.replaceState(null, "", current);
      setUrlInputState(shared);
      void importScore({ kind: "song", url: shared });
    } else {
      restoreLocation(initialLocation);
    }
    return () => {
      activeRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    const restoreFromUrl = () => restoreLocation(readReaderLocation(new URL(window.location.href)));
    window.addEventListener("popstate", restoreFromUrl);
    return () => window.removeEventListener("popstate", restoreFromUrl);
  }, [document]);

  useEffect(() => {
    const request = loadState.kind === "loading" ? loadState.request : loadState.kind === "error" ? loadState.retry : null;
    if (!document || request?.kind === "restore") return;
    const url = createReaderUrl({
      currentUrl: new URL(window.location.href),
      sourceUrl: document.song.sourceUrl,
      trackId: document.track.id,
      settings: readerSettings,
    });
    if (url.href !== window.location.href) {
      if (urlHistoryMode.current === "push") window.history.pushState(null, "", url);
      else window.history.replaceState(null, "", url);
    }
    urlHistoryMode.current = "replace";
  }, [document, readerSettings, loadState]);

  // Page identity: tabs, history, bookmarks and saved PDFs are named after the song (F21).
  useEffect(() => {
    window.document.title = document ? `${songTitle(document)} · ${APP_NAME}` : DEFAULT_DOCUMENT_TITLE;
  }, [document]);

  // After a user-initiated song import, move focus to the page heading (F21).
  useEffect(() => {
    if (!document || !focusAfterOpen.current) return;
    focusAfterOpen.current = false;
    window.scrollTo({ top: 0 });
    window.document.getElementById("score-page")?.focus({ preventScroll: true });
  }, [document]);

  // Recent songs: a new song (or part) moves to the top; bar changes update it in place.
  useEffect(() => {
    if (!document) return;
    const key = `${document.song.id}/${document.track.id}`;
    const isNew = rememberedSong.current !== key;
    rememberedSong.current = key;
    recentSongs.remember({
      sourceUrl: document.song.sourceUrl,
      title: document.song.title,
      artist: document.song.artist,
      trackId: document.track.id,
      trackName: document.track.name,
      bar: readerSettings.bar,
    }, { keepOrder: !isNew });
  }, [document, readerSettings.bar]);

  // Offline failures retry once, automatically, when the connection returns.
  useEffect(() => {
    if (loadState.kind !== "error" || !loadState.offline || !loadState.retry || autoRetried.current) return;
    const request = loadState.retry;
    const onOnline = () => {
      autoRetried.current = true;
      void importScore(request);
    };
    window.addEventListener("online", onOnline, { once: true });
    return () => window.removeEventListener("online", onOnline);
  }, [loadState]);

  function setUrlInput(value: string) {
    setUrlInputState(value);
    // Field errors clear as soon as the user edits the field (F21).
    setLoadState((state) => (state.kind === "error" && state.source === "field" ? { kind: "idle" } : state));
  }

  function fail(failure: ImportFailure, request: ImportIntent) {
    setLoadState({ kind: "error", ...failure });
    // With no song open, put the link that failed back in the field so it can be fixed.
    if (request.kind !== "track") {
      setUrlInputState((value) => value || (request.kind === "song" ? request.url : request.location.url));
    }
  }

  async function importScore(request: ImportIntent) {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setLoadState({ kind: "loading", request });
    reader.setMeasureError(null);
    if (request.kind !== "track") setAnnouncement("Importing the song…");

    try {
      const response = await fetch("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          request.kind === "restore"
            ? { url: request.location.url, ...(request.location.trackId !== null ? { partId: request.location.trackId } : {}) }
            : request.kind === "track" ? { url: request.url, partId: request.partId } : { url: request.url },
        ),
        signal: controller.signal,
      });
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (controller.signal.aborted || activeRequest.current !== controller) return;

      const serverError = apiErrorSchema.safeParse(body);
      if (serverError.success || !response.ok) {
        fail(describeImportFailure(response.status, serverError.success ? serverError.data.error : null, request), request);
        return;
      }

      const result = importResultSchema.safeParse(body);
      if (!result.success) {
        fail({
          message: "The song arrived incomplete.",
          detail: result.error.issues[0] ? `${result.error.issues[0].path.join(".")}: ${result.error.issues[0].message}` : null,
          retry: request,
          source: "request",
        }, request);
        return;
      }

      autoRetried.current = false;
      const userInitiated = request.kind === "song" || (request.kind === "restore" && request.userInitiated === true);
      urlHistoryMode.current = request.kind === "restore" && !request.userInitiated ? "replace" : "push";
      focusAfterOpen.current = userInitiated;
      setDocument(result.data);
      setLoadState({ kind: "idle" });
      setUrlInputState("");
      if (request.kind !== "track") {
        const bars = result.data.track.measures.length;
        setAnnouncement(`Opened ${result.data.song.title}, ${splitTrackName(result.data.track.name).part}, ${bars} ${bars === 1 ? "bar" : "bars"}.`);
      }
      if (request.kind === "restore") {
        reader.restoreSettings(request.location.settings, result.data.track);
      } else {
        reader.setSettings((settings) => ({
          ...settings,
          transpose: request.kind === "song" ? 0 : settings.transpose,
          bar: null,
        }));
        reader.resetMeasurePosition(result.data.track);
      }
      trackPicker.setOpen(false);
      if (request.kind !== "track") trackPicker.showAllTracks();
    } catch (error: unknown) {
      if (controller.signal.aborted || activeRequest.current !== controller) return;
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      fail({
        message: offline
          ? "You appear to be offline."
          : "Couldn't reach the Note/line server. Check your connection.",
        detail: error instanceof Error ? error.message : String(error),
        retry: request,
        source: "request",
        offline: offline || undefined,
      }, request);
      if (request.kind !== "track") setAnnouncement("");
    } finally {
      if (activeRequest.current === controller) activeRequest.current = null;
    }
  }

  function restoreLocation(location: ReaderLocation, options: { userInitiated?: boolean } = {}) {
    activeRequest.current?.abort();
    activeRequest.current = null;
    urlHistoryMode.current = "replace";
    reader.setMeasureError(null);
    trackPicker.setOpen(false);
    trackPicker.showAllTracks();
    if (location.kind === "empty") {
      setDocument(null);
      setLoadState({ kind: "idle" });
      setUrlInputState("");
      setAnnouncement("");
      reader.resetReader();
      return;
    }
    if (document?.song.sourceUrl === location.url && location.trackId === document.track.id) {
      setLoadState({ kind: "idle" });
      reader.restoreSettings(location.settings, document.track);
      return;
    }
    void importScore({ kind: "restore", location, ...(options.userInitiated ? { userInitiated: true } : {}) });
  }

  /** Validate a pasted/typed Songsterr link (tolerantly) and import the whole song. */
  function submitUrl(value: string) {
    const result = parseSongLink(value);
    if (!result.ok) {
      activeRequest.current?.abort();
      activeRequest.current = null;
      setLoadState({
        kind: "error",
        message: result.message,
        detail: null,
        retry: null,
        source: "field",
        ...(result.query ? { query: result.query } : {}),
      });
      return false;
    }
    // The open song again ("Reload", RF13): refresh in place — same part (or the
    // part the link names), same bar, transposition and scroll position.
    const open = document ? parseSongLink(document.song.sourceUrl) : null;
    if (document && open?.ok && open.songId === result.songId) {
      const linkedPart = Number(new URL(result.url).hash.match(/^#t(\d+)$/)?.[1] ?? Number.NaN);
      const partId = Number.isInteger(linkedPart) ? linkedPart : document.track.id;
      const part = document.song.tracks.find((track) => track.id === partId);
      if (part && part.id !== document.track.id) {
        selectTrack(part);
        return true;
      }
      void importScore({
        kind: "restore",
        location: { kind: "score", url: open.url, trackId: document.track.id, settings: readerSettings },
      });
      return true;
    }
    setUrlInputState(result.url);
    void importScore({ kind: "song", url: result.url });
    return true;
  }

  /** Open a song at a given part and bar (examples, recent songs). Adds a history entry. */
  function openSong({ url, trackId, bar, settings }: {
    url: string; trackId: number | null; bar?: number | null; settings?: Partial<ReaderSettings>;
  }) {
    const link = parseSongLink(url);
    if (!link.ok) {
      setLoadState({ kind: "error", message: link.message, detail: null, retry: null, source: "field" });
      return;
    }
    const location: ScoreReaderLocation = {
      kind: "score",
      url: link.url,
      trackId,
      settings: { ...preferredReaderSettings(), ...settings, bar: bar ?? null },
    };
    setUrlInputState(link.url);
    restoreLocation(location, { userInitiated: true });
  }

  function openRecent(recent: RecentSong) {
    openSong({ url: recent.sourceUrl, trackId: recent.trackId, bar: recent.bar });
  }

  /** Close the song and return to the start screen (brand link). */
  function goHome() {
    const home = new URL(window.location.href);
    home.search = "";
    home.hash = "";
    if (home.href !== window.location.href) window.history.pushState(null, "", home);
    restoreLocation({ kind: "empty" });
  }

  /** Abort the import in flight. */
  function cancelImport() {
    const request = loadState.kind === "loading" ? loadState.request : null;
    activeRequest.current?.abort();
    activeRequest.current = null;
    setLoadState({ kind: "idle" });
    setAnnouncement("Import cancelled.");
    if (!document && request && request.kind !== "track") {
      setUrlInputState(request.kind === "song" ? request.url : request.location.url);
      if (request.kind === "restore") {
        // Don't leave a ?song= in the address that would re-import on reload.
        const home = new URL(window.location.href);
        home.search = "";
        window.history.replaceState(null, "", home);
      }
    }
  }

  /** Switch the open song to another part. */
  function selectTrack(track: TrackSummary) {
    if (!document) return;
    if (track.id === document.track.id) {
      activeRequest.current?.abort();
      activeRequest.current = null;
      setLoadState({ kind: "idle" });
      trackPicker.setOpen(false);
      return;
    }
    if (
      loadState.kind === "loading" &&
      loadState.request.kind === "track" &&
      loadState.request.partId === track.id
    ) {
      trackPicker.setOpen(false);
      return;
    }
    trackPicker.setOpen(false);
    // Toasts name the part the way the parts list does ("French Horn", not "Alan Robinson | French Horn"; RF20).
    void importScore({ kind: "track", url: document.song.sourceUrl, partId: track.id, name: splitTrackName(track.name).part });
  }

  function retry(request: ImportIntent) {
    void importScore(request);
  }

  function dismissError() {
    setLoadState({ kind: "idle" });
  }

  const pendingTrackId = loadState.kind === "loading" && loadState.request.kind === "track" ? loadState.request.partId : null;

  return {
    urlInput,
    setUrlInput,
    document,
    loadState,
    /** A whole-song import (not a part switch) is in flight. */
    isImporting: loadState.kind === "loading" && loadState.request.kind !== "track",
    /** The URL field itself is invalid (as opposed to a failed request). */
    inputHasError: loadState.kind === "error" && loadState.source === "field",
    pendingTrackId,
    /** Polite live-region text for song imports (rendered by ImportFeedback). */
    announcement,
    submitUrl,
    openSong,
    openRecent,
    goHome,
    cancelImport,
    selectTrack,
    retry,
    dismissError,
    recents: recentSongs.recents,
    removeRecent: recentSongs.remove,
    clearRecents: recentSongs.clear,
  };
}

export type SongImportState = ReturnType<typeof useSongImport>;
