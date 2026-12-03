import { useEffect } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { ExternalLink, X } from "lucide-react";
import { noteParts } from "../shared/model";
import type { AccidentalStyle, ImportResult } from "../shared/model";
import type { ScorePlaybackProps } from "../shared/playback-contract";
import type { ReaderSettings } from "../shared/reader-location";
import { DEFAULT_READER_SETTINGS } from "../shared/reader-location";
import { splitTrackName } from "../shared/track-info";
import { AccidentalIcon } from "./Accidental";
import { splitNoteName } from "./notation/metrics";
import { RhythmMark } from "./RhythmMark";
import { Score } from "./Score";
import { spokenPitch } from "./score-layout";
import { TrackIcon } from "./TrackIcon";

type ScorePaperProps = {
  /** The imported song, or null to show `empty` inside the page instead. */
  document: ImportResult | null;
  settings: ReaderSettings;
  /** When provided, non-default settings show as removable chips beside the part title (F18). */
  onSettingsChange?: Dispatch<SetStateAction<ReaderSettings>>;
  hasLyrics: boolean;
  focusMeasure: number | null;
  /** Legacy single-bar highlight; superseded by `playback`. */
  playbackMeasure?: number | null;
  /** Shared playhead / selection props for the score (plan decision 5). */
  playback?: ScorePlaybackProps;
  /** Rendered inside the page when no song is open. */
  empty: ReactNode;
};

function semitones(amount: number) {
  return `${amount} semitone${amount === 1 ? "" : "s"}`;
}

/**
 * A note name with a drawn accidental and the octave, e.g. C♯4 (never a
 * fallback-font ♯). The glyphs are hidden from assistive tech and the spoken
 * name ("C sharp 4") is real text: aria-label on a role-less span is ignored (RS10).
 */
function NoteName({ midi, style }: { midi: number; style: AccidentalStyle }) {
  const { name, octave } = noteParts(midi, style);
  const { letter, accidental } = splitNoteName(name);
  return (
    <span className="note-name">
      <span aria-hidden="true">{letter}{accidental && <AccidentalIcon kind={accidental} />}<span className="note-octave">{octave}</span></span>
      <span className="sr-only">{spokenPitch(midi, style)}</span>
    </span>
  );
}

/** The printable page (#score-page): engraved title block, metadata strip, conversion notes and the score. */
/**
 * The print footer is drawn in the @page bottom margin (base.css `@bottom-center`, which reads
 * `--print-footer` from :root), so it repeats on every page and can never sit on the music (RS15).
 */
function usePrintFooter(text: string | null) {
  useEffect(() => {
    const root = globalThis.document.documentElement;
    if (text) root.style.setProperty("--print-footer", JSON.stringify(text));
    else root.style.removeProperty("--print-footer");
    return () => { root.style.removeProperty("--print-footer"); };
  }, [text]);
}

export function ScorePaper({ document, settings, onSettingsChange, hasLyrics, focusMeasure, playbackMeasure = null, playback, empty }: ScorePaperProps) {
  const footerName = document ? splitTrackName(document.track.name) : null;
  usePrintFooter(document && footerName
    ? `Note/line · ${document.song.title} — ${footerName.part}${footerName.performer ? ` (${footerName.performer})` : ""} · ${document.song.sourceUrl}`
    : null);
  if (!document) {
    return <article id="score-page" className="score-paper empty-paper" tabIndex={-1}>{empty}</article>;
  }

  const { transpose, accidentalStyle, zoom, showLyrics } = settings;
  const { song, track } = document;
  const { part, performer } = splitTrackName(track.name);
  const timeSignatures = [...new Set(track.measures.map((measure) => `${measure.timeSignature.beats}/${measure.timeSignature.unit}`))];
  const tempo = track.tempos[0];
  const tempoChanges = track.tempos.length > 1;
  const barCount = track.measures.length;

  const chips: { key: string; label: ReactNode; reset: Partial<ReaderSettings>; spoken: string }[] = [];
  if (transpose !== 0 && !track.isPercussion) {
    chips.push({ key: "transpose", label: `${transpose > 0 ? "+" : "−"}${semitones(Math.abs(transpose))}`, reset: { transpose: 0 }, spoken: `Transposed ${transpose > 0 ? "up" : "down"} ${semitones(Math.abs(transpose))}. Reset to original pitch` });
  }
  if (accidentalStyle !== DEFAULT_READER_SETTINGS.accidentalStyle) {
    chips.push({ key: "accidentals", label: <>Flats <AccidentalIcon kind="flat" /></>, reset: { accidentalStyle: "sharps" }, spoken: "Flat note names. Switch back to sharps" });
  }
  if (hasLyrics && !showLyrics) {
    chips.push({ key: "lyrics", label: "Lyrics hidden", reset: { showLyrics: true }, spoken: "Lyrics hidden. Show lyrics" });
  }
  if (zoom !== DEFAULT_READER_SETTINGS.zoom) {
    chips.push({ key: "zoom", label: `Notes ${zoom}%`, reset: { zoom: 100 }, spoken: `Note size ${zoom}%. Reset to 100%` });
  }

  return (
    <article id="score-page" className="score-paper" tabIndex={-1} aria-labelledby="score-title">
      <header className="paper-heading">
        <h1 id="score-title" className="song-title">{song.title}</h1>
        <p className="song-artist">{song.artist}</p>

        <div className="part-line">
          <span className="part-icon"><TrackIcon track={track} /></span>
          <h2 className="part-name">{part}</h2>
          {performer && <span className="part-performer">{performer}</span>}
          {onSettingsChange && chips.length > 0 && (
            <ul className="setting-chips" aria-label="Changed view settings">
              {chips.map((chip) => (
                <li key={chip.key}>
                  <button className="chip setting-chip" type="button" aria-label={chip.spoken} title="Reset"
                    onClick={() => onSettingsChange((current) => ({ ...current, ...chip.reset }))}>
                    <span>{chip.label}</span><X size={12} strokeWidth={2} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <dl className="score-metadata">
          <div><dt>Time</dt><dd>{timeSignatures.join(", ")}</dd></div>
          {tempo && (
            <div>
              <dt>Tempo</dt>
              <dd>
                <RhythmMark title="quarter note" /> = {Number(tempo.bpm.toFixed(1))}
                {tempoChanges && <span className="meta-note">, changes later</span>}
              </dd>
            </div>
          )}
          {track.range && !track.isPercussion && (
            <div>
              <dt>Range</dt>
              <dd><NoteName midi={track.range.low + transpose} style={accidentalStyle} /><span aria-hidden="true">–</span><span className="sr-only"> to </span><NoteName midi={track.range.high + transpose} style={accidentalStyle} /></dd>
            </div>
          )}
          <div><dt>Length</dt><dd>{barCount} {barCount === 1 ? "bar" : "bars"}</dd></div>
          {!track.isPercussion && (
            <div className={transpose === 0 ? "meta-key-original" : undefined}><dt>Key</dt><dd>{transpose === 0 ? "Original" : `${transpose > 0 ? "+" : "−"}${semitones(Math.abs(transpose))}`}</dd></div>
          )}
          <div className="meta-source">
            <dt className="sr-only">Source</dt>
            <dd>
              <a className="source-link" href={song.sourceUrl} target="_blank" rel="noreferrer">
                Songsterr<ExternalLink size={12} strokeWidth={2} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
              </a>
            </dd>
          </div>
        </dl>
      </header>

      {document.warnings.length > 0 && (
        <details className="conversion-notes">
          <summary>Conversion notes <span className="chip">{document.warnings.length}</span></summary>
          <ul>{document.warnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}</ul>
        </details>
      )}

      <div className="score-content">
        {track.isVocal && !hasLyrics && <p className="lyrics-unavailable">This part has no lyrics on Songsterr.</p>}
        <Score
          track={track}
          transpose={transpose}
          accidentalStyle={accidentalStyle}
          zoom={zoom}
          focusMeasure={focusMeasure}
          showLyrics={showLyrics}
          playbackMeasure={playbackMeasure}
          {...playback}
        />
      </div>

      <footer className="print-footer" aria-hidden="true">
        Note/line · {song.title} — {part}{performer ? ` (${performer})` : ""} · {song.sourceUrl}
      </footer>
    </article>
  );
}
