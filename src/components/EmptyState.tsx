import { useState } from "react";
import { BookOpen, ExternalLink, Guitar, MicVocal, Piano, Puzzle, Wind, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { relativeTime } from "../hooks/useRecentSongs";
import type { RecentSong } from "../hooks/useRecentSongs";
import type { ImportIntent, LoadState } from "../hooks/useSongImport";
import { EXAMPLE_URL } from "../shared/model";
import { splitTrackName } from "../shared/track-info";
import { ICON } from "./icons";
import { NotationSample } from "./NotationSample";
import { SongLinkForm } from "./SongLinkForm";
import type { SongLinkMessage } from "./SongLinkForm";

export type ExampleSong = {
  title: string;
  artist: string;
  part: string;
  url: string;
  trackId: number;
  /** First bar with notes, so the example opens on music rather than rests. */
  bar: number;
  icon: LucideIcon;
};

const IN_MY_LIFE_URL = "https://www.songsterr.com/a/wsa/beatles-in-my-life-vocal-tab-s2814";

export const EXAMPLE_SONGS: ExampleSong[] = [
  { title: "God Only Knows", artist: "The Beach Boys", part: "Lead vocal", url: EXAMPLE_URL, trackId: 0, bar: 9, icon: MicVocal },
  { title: "God Only Knows", artist: "The Beach Boys", part: "French horn", url: EXAMPLE_URL, trackId: 5, bar: 1, icon: Wind },
  { title: "In My Life", artist: "The Beatles", part: "Bass", url: IN_MY_LIFE_URL, trackId: 6, bar: 1, icon: Guitar },
  { title: "In My Life", artist: "The Beatles", part: "Piano solo", url: IN_MY_LIFE_URL, trackId: 8, bar: 39, icon: Piano },
];

const USERSCRIPT_URL = "/songsterr-note-line.user.js";
const RECENTS_COLLAPSED = 3;

type EmptyStateProps = {
  urlInput: string;
  onUrlInputChange: (value: string) => void;
  onSubmit: (value: string) => void;
  loadState: LoadState;
  onCancel: () => void;
  onRetry: (request: ImportIntent) => void;
  onOpenExample: (example: ExampleSong) => void;
  recents: RecentSong[];
  onOpenRecent: (recent: RecentSong) => void;
  onRemoveRecent: (songId: number) => void;
  onClearRecents: () => void;
  /** Opens the full reading key (hosted by the reader chrome). */
  onOpenHelp?: () => void;
};

function loadingLabel(request: ImportIntent) {
  if (request.kind === "restore") {
    const example = EXAMPLE_SONGS.find((item) => item.url === request.location.url && item.trackId === request.location.trackId);
    if (example) return `${example.title} · ${example.part}`;
  }
  return null;
}

/**
 * The start screen (F15/V9/F14): a centred sheet with the promise, the link
 * field, how to get a link, examples that land on music, recent songs, and a
 * real playable notation sample with callouts. While a song loads with
 * nothing open it becomes a page skeleton with Cancel (F21).
 */
export function EmptyState({
  urlInput, onUrlInputChange, onSubmit, loadState, onCancel, onRetry, onOpenExample,
  recents, onOpenRecent, onRemoveRecent, onClearRecents, onOpenHelp,
}: EmptyStateProps) {
  const [showAllRecents, setShowAllRecents] = useState(false);
  const loading = loadState.kind === "loading" && loadState.request.kind !== "track" ? loadState.request : null;

  if (loading) {
    const label = loadingLabel(loading);
    return (
      <div className="home"><div className="home-sheet home-loading" aria-busy="true">
        <div className="home-loading-status">
          <span className="home-loading-dot" aria-hidden="true" />
          <p role="status">Opening {label ?? "the song"}…</p>
          <button className="button" type="button" onClick={onCancel}>Cancel</button>
        </div>
        <div className="skeleton" aria-hidden="true">
          <span className="skeleton-title" />
          <span className="skeleton-line skeleton-line-short" />
          <span className="skeleton-meta" />
          {[0, 1, 2].map((row) => (
            <span key={row} className="skeleton-system">
              {Array.from({ length: 8 }, (_, index) => <span key={index} className="skeleton-note" style={{ animationDelay: `${(row * 8 + index) * 40}ms` }} />)}
            </span>
          ))}
        </div>
      </div></div>
    );
  }

  const error = loadState.kind === "error" ? loadState : null;
  const message: SongLinkMessage = error
    ? {
      tone: "error",
      text: error.message,
      ...(error.query ? { query: error.query } : {}),
      ...(error.retry ? { onRetry: () => error.retry && onRetry(error.retry) } : {}),
      detail: error.detail,
    }
    : { tone: "hint", text: <>Like <span className="home-example-link">songsterr.com/a/wsa/…-s31795</span> — from the website or the app’s Share button.</> };
  const visibleRecents = showAllRecents ? recents : recents.slice(0, RECENTS_COLLAPSED);

  return (
    <div className="home"><div className="home-sheet">
      <div className="home-grid">
        <section className="home-intro" aria-labelledby="home-title">
          <h1 id="home-title">Read any song as letter notes.</h1>
          <p className="home-lede">
            Paste a link from Songsterr, pick a voice or instrument, and read every pitch as a letter — with its
            rhythm and words. No staff notation needed.
          </p>

          <SongLinkForm
            id="song-url"
            variant="hero"
            value={urlInput}
            onChange={onUrlInputChange}
            onSubmit={onSubmit}
            busy={false}
            message={message}
            autoFocus
            compactPlaceholder="Songsterr link"
          />

          <ol className="home-steps" aria-label="How to get a link">
            <li>
              <span className="home-step-number" aria-hidden="true">1</span>
              <span>
                Find the song on{" "}
                <a className="text-button" href="https://www.songsterr.com/" target="_blank" rel="noreferrer">
                  songsterr.com<ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
                </a>
              </span>
            </li>
            <li><span className="home-step-number" aria-hidden="true">2</span><span>Copy its address</span></li>
            <li><span className="home-step-number" aria-hidden="true">3</span><span>Paste it here</span></li>
          </ol>

          {recents.length > 0 && (
            <section className="home-recents" aria-labelledby="home-recents-title">
              <div className="home-section-heading">
                <h2 id="home-recents-title">Pick up where you left off</h2>
                <button className="text-button home-clear" type="button" onClick={onClearRecents}>Clear</button>
              </div>
              <ul>
                {visibleRecents.map((recent) => (
                  <li key={recent.songId} className="recent-row">
                    <button className="recent-open" type="button" onClick={() => onOpenRecent(recent)}>
                      <span className="recent-title">{recent.title}</span>
                      <span className="recent-meta">
                        {recent.artist} · {splitTrackName(recent.trackName).part}{recent.bar ? ` · bar ${recent.bar}` : ""}
                      </span>
                      <span className="recent-time">{relativeTime(recent.openedAt)}</span>
                    </button>
                    <button
                      className="icon-button recent-remove"
                      type="button"
                      aria-label={`Remove ${recent.title} from recent songs`}
                      onClick={() => onRemoveRecent(recent.songId)}
                    >
                      <X {...ICON} />
                    </button>
                  </li>
                ))}
              </ul>
              {recents.length > RECENTS_COLLAPSED && (
                <button className="text-button home-more" type="button" aria-expanded={showAllRecents} onClick={() => setShowAllRecents((value) => !value)}>
                  {showAllRecents ? "Show fewer" : `Show all ${recents.length}`}
                </button>
              )}
            </section>
          )}

          <section className="home-examples" aria-labelledby="home-examples-title">
            <h2 id="home-examples-title" className="home-section-label">{recents.length > 0 ? "Or try one" : "No link handy? Try one"}</h2>
            <ul>
              {EXAMPLE_SONGS.map((example) => {
                const Icon = example.icon;
                return (
                  <li key={`${example.url}-${example.trackId}`}>
                    <button className="example-chip" type="button" onClick={() => onOpenExample(example)}>
                      <Icon {...ICON} />
                      <span className="example-text">
                        <span className="example-title">{example.title}</span>
                        <span className="example-part">{example.part}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </section>

        <section className="home-sample" aria-label="What the notation looks like">
          <NotationSample />
        </section>
      </div>

      <footer className="home-footer">
        {onOpenHelp && (
          <button className="text-button" type="button" onClick={onOpenHelp}>
            <BookOpen {...ICON} />
            Full reading key
          </button>
        )}
        <a className="text-button" href={USERSCRIPT_URL} target="_blank" rel="noreferrer">
          <Puzzle {...ICON} />
          <span>Add a “Read letter notes” button to Songsterr <span className="home-footer-note">(userscript)</span></span>
        </a>
      </footer>
    </div></div>
  );
}
