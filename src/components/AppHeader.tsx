import { useEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { Check, Link2, Pencil, Share2, X } from "lucide-react";
import type { RecentSong } from "../hooks/useRecentSongs";
import { useShareLink } from "../hooks/useShareLink";
import { parseSongLink } from "../shared/reader-location";
import { splitTrackName } from "../shared/track-info";
import { BrandMark, BrandWordmark } from "./BrandMark";
import { ICON } from "./icons";
import { SongLinkForm } from "./SongLinkForm";
import type { SongLinkMessage } from "./SongLinkForm";

const OPEN_SONG_FORM_EVENT = "noteline:open-song-form";

/**
 * "Open another song" from anywhere (e.g. the compact Settings sheet): scrolls
 * to the top and opens the header's link field with recent songs. Close your
 * own overlay first so focus can move into the field.
 */
export function openSongForm() {
  window.dispatchEvent(new Event(OPEN_SONG_FORM_EVENT));
}

export type HeaderSong = {
  title: string;
  artist: string;
  partName: string;
  sourceUrl: string;
};

type AppHeaderProps = {
  /** The open song, or null on the start screen (the import form then lives in the page). */
  song: HeaderSong | null;
  urlInput: string;
  onUrlInputChange: (value: string) => void;
  /** Submit the header form; returns false when the link is invalid. */
  onImport: (value: string) => boolean | void;
  /** A whole-song import is in flight (header progress bar + button spinner). */
  isImporting: boolean;
  onCancelImport: () => void;
  /** Validation error for the header field (shown under it while the form is open). */
  fieldError: { message: string; query?: string } | null;
  /** Brand link: close the song and return to the start screen. */
  onHome: () => void;
  recents: RecentSong[];
  onOpenRecent: (recent: RecentSong) => void;
  /** Link to the live view (playhead, speed, loop), built when sharing. Defaults to the page URL. */
  getShareUrl?: () => string;
};

/**
 * The app header (V15/M4/F4/F14/F23).
 * - Start screen: brand only; the import form lives in the page.
 * - Song open: brand · song chip ("God Only Knows · The Beach Boys  Change song") · Copy link.
 *   The chip swaps to an empty, focused link field with recent songs underneath.
 * - Compact screens with a song open collapse to one 48px row: mark, the part
 *   name while the page title is on screen (the song title once it scrolls
 *   away, RV14), a pencil "Change song" button and Share/Copy link.
 */
export function AppHeader({
  song, urlInput, onUrlInputChange, onImport, isImporting, onCancelImport, fieldError, onHome, recents, onOpenRecent,
  getShareUrl,
}: AppHeaderProps) {
  const [formOpen, setFormOpen] = useState(false);
  const chipButton = useRef<HTMLButtonElement | null>(null);
  const header = useRef<HTMLElement | null>(null);
  const part = song ? splitTrackName(song.partName).part : "";
  const shareLink = useShareLink({ getShareUrl, title: song ? `${song.title} – ${part}` : null });
  const { state: copyState, share, nativeShare } = shareLink;
  const showForm = song !== null && formOpen;
  const titleOffscreen = usePageTitleOffscreen(song ? `${song.sourceUrl}|${song.partName}` : null);

  // "Open another song" from elsewhere (compact Settings sheet, RF15): scroll up and show the form.
  const hasSong = song !== null;
  useEffect(() => {
    if (!hasSong) return;
    const onRequest = () => {
      window.scrollTo({ top: 0 });
      // Next frame: let the overlay that asked finish closing (and restoring focus) before the field takes it.
      requestAnimationFrame(() => setFormOpen(true));
    };
    window.addEventListener(OPEN_SONG_FORM_EVENT, onRequest);
    return () => window.removeEventListener(OPEN_SONG_FORM_EVENT, onRequest);
  }, [hasSong]);

  // A new song opened (or we went home): fold the form back into the chip.
  useEffect(() => {
    setFormOpen(false);
  }, [song?.sourceUrl, song?.partName]);

  // A reload of the open song (same title and part) finished: fold the form back too (RF13).
  const wasImporting = useRef(isImporting);
  useEffect(() => {
    const finished = wasImporting.current && !isImporting;
    wasImporting.current = isImporting;
    if (finished && urlInput === "" && !fieldError) setFormOpen(false);
  }, [isImporting, urlInput, fieldError]);

  // Click outside an untouched form closes it.
  useEffect(() => {
    if (!showForm) return;
    const onPointerDown = (event: PointerEvent) => {
      if (header.current?.contains(event.target as Node)) return;
      if (urlInput.trim() === "" && !isImporting) setFormOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [showForm, urlInput, isImporting]);

  function closeForm() {
    setFormOpen(false);
    onUrlInputChange("");
    requestAnimationFrame(() => chipButton.current?.focus());
  }

  function handleHome(event: MouseEvent<HTMLAnchorElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onHome();
  }

  const openLink = song ? parseSongLink(song.sourceUrl) : null;
  const typedLink = parseSongLink(urlInput);
  const isReload = openLink?.ok && typedLink.ok && typedLink.songId === openLink.songId;
  const message: SongLinkMessage | null = fieldError
    ? { tone: "error", text: fieldError.message, ...(fieldError.query ? { query: fieldError.query } : {}) }
    : null;
  const otherRecents = recents.filter((recent) => !openLink?.ok || recent.songId !== openLink.songId).slice(0, 6);

  return (
    <header
      ref={header}
      className={`app-header${song ? " has-song" : " is-home"}${showForm ? " is-form-open" : ""}${titleOffscreen ? " is-title-offscreen" : ""}`}
      aria-busy={isImporting || undefined}
    >
      <a className="brand" href="/" onClick={handleHome} aria-label="Note/line, start screen">
        <BrandMark />
        <BrandWordmark />
      </a>

      {song && !showForm && (
        <>
          <button
            ref={chipButton}
            className="song-chip"
            type="button"
            onClick={() => setFormOpen(true)}
            aria-label={`${song.title} by ${song.artist}, ${part}. Change song`}
          >
            <span className="song-chip-text">
              <span className="song-chip-title">{song.title}</span>
              <span className="song-chip-artist">{song.artist}</span>
              <span className="song-chip-part" aria-hidden="true">{part}</span>
            </span>
            <span className="song-chip-action">
              <Pencil {...ICON} />
              <span className="song-chip-action-label">Change song</span>
            </span>
          </button>
          <div className="header-actions">
            <button className="button button-quiet header-share" type="button" onClick={() => void share()} aria-label={copyState === "idle" ? (nativeShare ? "Share link to this view" : "Copy link to this view") : shareLink.label}>
              {copyState === "copied" ? <Check {...ICON} /> : nativeShare ? <Share2 {...ICON} /> : <Link2 {...ICON} />}
              <span className="header-share-label">{shareLink.label}</span>
            </button>
            <span className="sr-only" role="status" aria-live="polite">{shareLink.announcement}</span>
          </div>
        </>
      )}

      {showForm && (
        <div className="header-form">
          <SongLinkForm
            id="song-url"
            variant="header"
            value={urlInput}
            onChange={onUrlInputChange}
            onSubmit={(value) => { onImport(value); }}
            busy={isImporting}
            busyLabel="Opening…"
            onCancelBusy={onCancelImport}
            submitLabel={isReload ? "Reload" : "Open"}
            message={message}
            autoFocus
            onEscape={closeForm}
            placeholder="Paste a song link"
            emptyPopover={otherRecents.length > 0 ? (
              <div className="header-recents">
                <p className="header-recents-heading" id="header-recents-heading">Recent songs</p>
                <ul aria-labelledby="header-recents-heading">
                  {otherRecents.map((recent) => (
                    <li key={recent.songId}>
                      <button type="button" className="header-recent" onClick={() => onOpenRecent(recent)}>
                        <span className="header-recent-title">{recent.title}</span>
                        <span className="header-recent-meta">{recent.artist} · {splitTrackName(recent.trackName).part}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : undefined}
          />
          <button className="icon-button header-form-close" type="button" aria-label="Keep the current song" onClick={closeForm}>
            <X {...ICON} />
          </button>
        </div>
      )}

      {isImporting && <span className="header-progress" aria-hidden="true" />}
    </header>
  );
}

/**
 * Whether the page's song title (#score-title) has scrolled above the viewport.
 * Compact headers show the part while the title is visible (no duplicate
 * title) and the song title once it has gone (RV14).
 */
function usePageTitleOffscreen(key: string | null) {
  const [offscreen, setOffscreen] = useState(false);
  useEffect(() => {
    setOffscreen(false);
    if (!key) return;
    const title = window.document.getElementById("score-title");
    if (!title || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setOffscreen(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(title);
    return () => observer.disconnect();
  }, [key]);
  return offscreen;
}
