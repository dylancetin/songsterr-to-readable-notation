import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { ArrowDownToLine, BookOpen, ListMusic, Printer, SlidersHorizontal } from "lucide-react";
import type { ScoreTrack } from "../shared/model";
import type { ReaderSettings } from "../shared/reader-location";
import { splitTrackName } from "../shared/track-info";
import type { TrackPickerState } from "../hooks/useTrackPickerState";
import type { PreferencesState } from "../hooks/usePreferences";
import { useCoarsePointer } from "../hooks/useLayoutTier";
import { ICON, ICON_LG } from "./icons";
import { Overlay } from "./Overlay";
import type { TransportController } from "./Playback";
import { BackToStartButton, BarField, BarReadoutButton, LoopButton, PlayButton, ProgressLine, SeekSlider, SpeedStepper, VolumeControl } from "./Playback";
import { AccidentalControl, LyricsToggle, PositionPanel, SettingsPanel, TransposeControl, ZoomControl } from "./SettingsSheet";
import { TrackIcon } from "./TrackIcon";

type ReaderToolbarProps = {
  track: ScoreTrack;
  playback: TransportController;
  settings: ReaderSettings;
  onSettingsChange: Dispatch<SetStateAction<ReaderSettings>>;
  hasLyrics: boolean;
  /** Reader-settings path for a bar jump (kept for wiring; the transport seeks via `playback`). */
  onJumpToMeasure?: (measure: number) => void;
  helpOpen: boolean;
  onToggleHelp: () => void;
  trackPicker: TrackPickerState;
  /** Device preferences for the settings sheet (keep screen on, shortcuts). Optional. */
  preferences?: PreferencesState;
  /** The open song (compact Settings "More": share, Songsterr link). Optional. */
  song?: { title: string; sourceUrl: string };
  /** Link to the live view for "Share link" (App's `getShareUrl`); defaults to the page URL. */
  getShareUrl?: () => string;
};

/**
 * How much of the transport fits on one line, from the reader's content width
 * (not the viewport: the docked parts sidebar and reading key both take room).
 *   full    everything inline (speed, loop, volume on fine pointers)
 *   roomy   volume moves to the Settings popover
 *   snug    speed moves to the Settings popover too
 *   tight   Settings, Loop and Parts become icon buttons
 * The width table is the first guess (coarse pointers have 44px controls, so
 * they count ~100px less); after layout the toolbar steps down further while
 * the row still overflows (e.g. a long readout), and re-guesses on resize.
 * The set-once settings row only exists where it fits on one line (RV5).
 */
export type TransportRoom = "full" | "roomy" | "snug" | "tight";
const ROOMS: readonly TransportRoom[] = ["full", "roomy", "snug", "tight"];
export const COARSE_ROOM_ALLOWANCE = 100;
export function transportRoom(width: number): TransportRoom {
  if (width >= 960) return "full";
  if (width >= 830) return "roomy";
  if (width >= 700) return "snug";
  return "tight";
}
/** Natural one-line width of the settings row (measured ≈1022px at 14px text; a wrap check backs it up). */
export const SETTINGS_ROW_MIN_WIDTH = 1030;

/**
 * The reader chrome around the score, in three tiers (plan decision 3):
 *  - expanded: sticky transport row + a settings row that scrolls away;
 *  - medium:   one sticky transport row, settings in a popover, parts in a slide-over;
 *  - compact:  a fixed bottom transport bar; position and settings in bottom sheets.
 * Keeps `--chrome-top` / `--chrome-bottom` on :root in sync with what is pinned.
 */
export function ReaderToolbar({
  track,
  playback,
  settings,
  onSettingsChange: setSettings,
  hasLyrics,
  helpOpen,
  onToggleHelp,
  trackPicker,
  preferences,
  song,
  getShareUrl,
}: ReaderToolbarProps) {
  const tier = trackPicker.tier;
  const compact = tier === "compact";
  const coarse = useCoarsePointer();
  const id = useId();
  const transport = useRef<HTMLElement | null>(null);
  const sentinel = useRef<HTMLSpanElement | null>(null);
  const settingsButton = useRef<HTMLButtonElement | null>(null);
  const positionButton = useRef<HTMLButtonElement | null>(null);
  /** Go-to sheet opens with the bar field focused (RF21, C2). */
  const positionField = useRef<HTMLInputElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [positionOpen, setPositionOpen] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [readerWidth, setReaderWidth] = useState(0);
  /** Extra steps down from the width table, found by measuring overflow. */
  const [roomSteps, setRoomSteps] = useState(0);
  const [settingsRowWraps, setSettingsRowWraps] = useState(false);
  const settingsRowRef = useRef<HTMLDivElement | null>(null);
  const { part } = splitTrackName(track.name);
  const firstNote = playback.firstNoteMeasure;

  // Overlays change shape between tiers; close them rather than morph mid-flight.
  useEffect(() => { setSettingsOpen(false); setPositionOpen(false); }, [tier]);

  // Publish pinned chrome heights for scroll logic (follow, bar jumps, scroll-padding).
  useLayoutEffect(() => {
    const element = transport.current;
    if (!element) return;
    const root = document.documentElement;
    const update = () => {
      const height = Math.round(element.getBoundingClientRect().height);
      root.style.setProperty("--chrome-top", compact ? "0px" : `${height}px`);
      root.style.setProperty("--chrome-bottom", compact ? `${height}px` : "0px");
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.setProperty("--chrome-top", "0px");
      root.style.setProperty("--chrome-bottom", "0px");
    };
  }, [compact]);

  // Room for the inline controls follows the reader's content width.
  useLayoutEffect(() => {
    const reader = transport.current?.closest<HTMLElement>(".reader");
    if (!reader) return;
    const update = () => {
      const style = getComputedStyle(reader);
      setReaderWidth(Math.round(reader.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(reader);
    return () => observer.disconnect();
  }, []);

  // Shadow under the sticky row only once it is actually stuck (V2).
  useEffect(() => {
    const marker = sentinel.current;
    if (!marker || compact) { setStuck(false); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry) setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0);
    });
    observer.observe(marker);
    return () => observer.disconnect();
  }, [compact]);

  const guess = readerWidth > 0 ? ROOMS.indexOf(transportRoom(readerWidth - (coarse ? COARSE_ROOM_ALLOWANCE : 0))) : 0;
  const room: TransportRoom = ROOMS[Math.min(ROOMS.length - 1, guess + roomSteps)] ?? "tight";
  const volumeInline = !coarse && tier === "expanded" && room === "full";
  const speedInline = room === "full" || room === "roomy";
  /** The set-once view controls sit inline only where they fit on one line (RV5). */
  const settingsRow = tier === "expanded" && readerWidth >= SETTINGS_ROW_MIN_WIDTH && !settingsRowWraps;

  // New width / part / tier: start again from the width table.
  useLayoutEffect(() => { setRoomSteps(0); setSettingsRowWraps(false); }, [readerWidth, track.id, tier, coarse]);

  // After every layout: step down while the transport row still overflows, and
  // drop the settings row if it wrapped (both reset by the effect above).
  useLayoutEffect(() => {
    const row = transport.current;
    if (!row || compact) return;
    const box = row.getBoundingClientRect();
    const right = box.right - parseFloat(getComputedStyle(row).paddingRight);
    const overflow = Array.from(row.children).some((child) => child.getBoundingClientRect().right > right + 1);
    if (overflow && guess + roomSteps < ROOMS.length - 1) setRoomSteps((steps) => steps + 1);
    const settingsElement = settingsRowRef.current;
    if (settingsElement) {
      const items = Array.from(settingsElement.children).filter((child) => child.getBoundingClientRect().width > 0);
      const first = items[0]?.getBoundingClientRect();
      const last = items.at(-1)?.getBoundingClientRect();
      if (first && last && last.top > first.bottom - 4) setSettingsRowWraps(true);
    }
  });

  // seekToMeasure moves the playhead, writes ?bar= and (via the follow hook) reveals the bar.
  const jump = (measure: number) => playback.seekToMeasure(measure);
  const openHelp = () => {
    setSettingsOpen(false);
    if (!helpOpen) onToggleHelp();
  };

  const partsButton = !trackPicker.docked && (
    <button
      className={`button parts-button${compact ? " is-stacked" : ""}`}
      type="button"
      aria-haspopup={tier === "expanded" ? undefined : "dialog"}
      aria-expanded={tier === "expanded" ? undefined : trackPicker.open}
      aria-controls="track-index"
      aria-label={`Parts. Current part: ${part}`}
      title="Choose a part"
      onClick={trackPicker.openParts}
    >
      {compact ? <ListMusic {...ICON_LG} /> : <TrackIcon track={track} />}
      <span className="parts-button-label">{compact ? "Parts" : part}</span>
    </button>
  );

  const settingsToggle = (
    <button
      ref={settingsButton}
      className={`button settings-button${compact ? " is-stacked" : ""}`}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={settingsOpen}
      aria-controls={`${id}-settings`}
      title="Practice and view settings"
      onClick={() => { setPositionOpen(false); setSettingsOpen((open) => !open); }}
    >
      <SlidersHorizontal {...(compact ? ICON_LG : ICON)} />
      <span className="settings-button-label">Settings</span>
    </button>
  );

  return (
    <div className={`reader-chrome is-${tier}`} data-room={compact ? undefined : room}>
      <span ref={sentinel} className="transport-sentinel" aria-hidden="true" />
      <section
        ref={transport}
        className={`transport ${compact ? "transport-bar" : "transport-row"}${stuck ? " is-stuck" : ""}`}
        aria-label="Playback"
      >
        {compact ? (
          <>
            <ProgressLine playback={playback} track={track} />
            <PlayButton playback={playback} />
            <BackToStartButton playback={playback} track={track} className="bar-back" />
            <BarReadoutButton
              playback={playback}
              track={track}
              buttonRef={positionButton}
              expanded={positionOpen}
              controls={`${id}-position`}
              onClick={() => { setSettingsOpen(false); setPositionOpen((open) => !open); }}
            />
            <div className="bar-wide-only bar-seek"><SeekSlider playback={playback} track={track} /></div>
            <LoopButton playback={playback} track={track} showLabel={false} className="bar-wide-only icon-loop" />
            {partsButton}
            {settingsToggle}
          </>
        ) : (
          <>
            <div className="transport-group transport-main">
              <PlayButton playback={playback} />
              <BackToStartButton playback={playback} track={track} />
            </div>
            <BarField playback={playback} track={track} onJump={jump} />
            <div className="transport-seek"><SeekSlider playback={playback} track={track} /></div>
            <div className="transport-group transport-practice">
              {speedInline && <div className="transport-speed"><span className="control-label" id={`${id}-speed`}>Speed</span><SpeedStepper playback={playback} labelledBy={`${id}-speed`} compact /></div>}
              <LoopButton playback={playback} track={track} showLabel={room !== "tight"} />
              {volumeInline && <VolumeControl playback={playback} />}
            </div>
            <div className="transport-group transport-end">
              {partsButton}
              {settingsToggle}
            </div>
          </>
        )}
      </section>

      {settingsRow && (
        <div ref={settingsRowRef} className="reader-settings" role="group" aria-label="View settings">
          <div className="settings-group">
            <span className="control-label" id={`${id}-transpose`}>Transpose</span>
            <TransposeControl settings={settings} setSettings={setSettings} labelledBy={`${id}-transpose`} disabled={track.isPercussion} />
            {/* The ♯/♭ glyphs say what this is; the label stays for screen readers (keeps the row on one line). */}
            <span className="sr-only" id={`${id}-accidentals`}>Accidentals</span>
            <AccidentalControl settings={settings} setSettings={setSettings} labelledBy={`${id}-accidentals`} />
          </div>
          <span className="settings-divider" aria-hidden="true" />
          <div className="settings-group">
            <span className="control-label" id={`${id}-zoom`}>Note size</span>
            <ZoomControl settings={settings} setSettings={setSettings} labelledBy={`${id}-zoom`} />
            {hasLyrics && <LyricsToggle settings={settings} setSettings={setSettings} />}
          </div>
          <span className="settings-spacer" />
          <div className="settings-group">
            <button className="button button-quiet" type="button" disabled={firstNote === null}
              aria-label={firstNote === null ? "This part has no notes" : `Go to the first note, bar ${firstNote}`}
              onClick={() => { if (firstNote !== null) jump(firstNote); }}>
              <ArrowDownToLine {...ICON} /><span>First note{firstNote !== null && <span className="quiet-detail"> · bar {firstNote}</span>}</span>
            </button>
            <span className="settings-divider" aria-hidden="true" />
            <button className="button button-quiet" type="button" onClick={() => window.print()}><Printer {...ICON} /><span>Print</span></button>
            <button className="button button-quiet" type="button" aria-pressed={helpOpen} aria-controls="reading-key" onClick={onToggleHelp}>
              <BookOpen {...ICON} /><span>Reading key</span>
            </button>
          </div>
        </div>
      )}

      <Overlay
        key={compact ? "sheet" : "popover"}
        id={`${id}-settings`}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        variant={compact ? "sheet" : "popover"}
        placement={compact ? "above" : "below"}
        anchorRef={settingsButton}
        title="Settings"
        className="settings-overlay"
      >
        <SettingsPanel
          playback={playback}
          track={track}
          settings={settings}
          setSettings={setSettings}
          hasLyrics={hasLyrics}
          onOpenHelp={openHelp}
          showVolume={!(coarse && compact) && !volumeInline}
          showView={!settingsRow}
          showPageActions={!settingsRow}
          preferences={preferences}
          song={compact ? song : undefined}
          getShareUrl={getShareUrl}
          onCloseSettings={() => setSettingsOpen(false)}
        />
      </Overlay>

      {compact && (
        <Overlay
          id={`${id}-position`}
          open={positionOpen}
          onClose={() => setPositionOpen(false)}
          variant="sheet"
          title="Go to"
          className="position-overlay"
          initialFocusRef={positionField}
        >
          <PositionPanel playback={playback} track={track} onJump={jump} onDone={() => setPositionOpen(false)} fieldRef={positionField} />
        </Overlay>
      )}
    </div>
  );
}
