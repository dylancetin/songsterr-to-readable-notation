import { useId, useSyncExternalStore } from "react";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { ArrowDownToLine, BookOpen, Check, ExternalLink, Link2, Maximize, Minimize, Minus, Plus, Printer, Share2, SkipBack, Pencil } from "lucide-react";
import type { ScoreTrack } from "../shared/model";
import type { ReaderSettings } from "../shared/reader-location";
import { splitTrackName } from "../shared/track-info";
import type { PreferencesState } from "../hooks/usePreferences";
import { keepAwakeEnabled } from "../hooks/usePreferences";
import { useShareLink } from "../hooks/useShareLink";
import { openSongForm } from "./AppHeader";
import { AccidentalIcon } from "./Accidental";
import { ICON } from "./icons";
import type { TransportController } from "./Playback";
import { BarField, LoopEditor, SeekSlider, SpeedStepper, StepBarButtons, Switch, VisualSyncControl, VolumeControl } from "./Playback";

/**
 * Settings content shared by every tier: the compact bottom sheet, the
 * medium/expanded popover and (for the view controls) the expanded inline row.
 * One component per control so each surface composes the same pieces.
 */

type SetSettings = Dispatch<SetStateAction<ReaderSettings>>;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

const ZOOM_STEPS = [75, 100, 125, 150] as const;

/* ------------------------------------------------------------------ */
/* View controls                                                        */
/* ------------------------------------------------------------------ */

export function TransposeControl({ settings, setSettings, labelledBy, disabled }: { settings: ReaderSettings; setSettings: SetSettings; labelledBy: string; disabled?: boolean }) {
  const { transpose } = settings;
  const shown = transpose > 0 ? `+${transpose}` : transpose < 0 ? `−${Math.abs(transpose)}` : "0";
  const spoken = transpose === 0 ? "original pitch" : `${transpose > 0 ? "up" : "down"} ${Math.abs(transpose)} semitone${Math.abs(transpose) === 1 ? "" : "s"}`;
  return (
    <div className="stepper transpose-stepper" role="group" aria-labelledby={labelledBy}>
      <button type="button" disabled={disabled || transpose <= -12} aria-label="Transpose down one semitone" onClick={() => setSettings((current) => ({ ...current, transpose: clamp(current.transpose - 1, -12, 12) }))}><Minus {...ICON} /></button>
      <output className={`stepper-value${transpose !== 0 ? " is-changed" : ""}`} aria-live="polite" aria-label={`Transposition: ${spoken}`}>{shown}</output>
      <button type="button" disabled={disabled || transpose >= 12} aria-label="Transpose up one semitone" onClick={() => setSettings((current) => ({ ...current, transpose: clamp(current.transpose + 1, -12, 12) }))}><Plus {...ICON} /></button>
    </div>
  );
}

export function AccidentalControl({ settings, setSettings, labelledBy }: { settings: ReaderSettings; setSettings: SetSettings; labelledBy: string }) {
  const { accidentalStyle } = settings;
  return (
    <div className="segmented accidental-segmented" role="group" aria-labelledby={labelledBy}>
      <button type="button" aria-label="Sharps" title="Name black keys with sharps" aria-pressed={accidentalStyle === "sharps"} onClick={() => setSettings((current) => ({ ...current, accidentalStyle: "sharps" }))}>
        <AccidentalIcon kind="sharp" className="segment-glyph" />
      </button>
      <button type="button" aria-label="Flats" title="Name black keys with flats" aria-pressed={accidentalStyle === "flats"} onClick={() => setSettings((current) => ({ ...current, accidentalStyle: "flats" }))}>
        <AccidentalIcon kind="flat" className="segment-glyph" />
      </button>
    </div>
  );
}

export function ZoomControl({ settings, setSettings, labelledBy }: { settings: ReaderSettings; setSettings: SetSettings; labelledBy: string }) {
  const { zoom } = settings;
  const index = Math.max(0, ZOOM_STEPS.indexOf(zoom as (typeof ZOOM_STEPS)[number]));
  return (
    <div className="stepper zoom-stepper" role="group" aria-labelledby={labelledBy}>
      <button type="button" disabled={index <= 0} aria-label="Smaller notes" onClick={() => setSettings((current) => ({ ...current, zoom: ZOOM_STEPS[Math.max(0, ZOOM_STEPS.indexOf(current.zoom as 100) - 1)] ?? 100 }))}><Minus {...ICON} /></button>
      <output className={`stepper-value${zoom !== 100 ? " is-changed" : ""}`} aria-live="polite" aria-label={`Note size ${zoom}%`}>{zoom}%</output>
      <button type="button" disabled={index >= ZOOM_STEPS.length - 1} aria-label="Larger notes" onClick={() => setSettings((current) => ({ ...current, zoom: ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, ZOOM_STEPS.indexOf(current.zoom as 100) + 1)] ?? 100 }))}><Plus {...ICON} /></button>
    </div>
  );
}

/**
 * Lyrics on/off. Binary settings are always switches (RV6) — the same control
 * as in the Settings panel, sized to sit inline in the expanded settings row.
 */
export function LyricsToggle({ settings, setSettings }: { settings: ReaderSettings; setSettings: SetSettings }) {
  return (
    <div className="inline-switch lyrics-toggle">
      <Switch checked={settings.showLyrics} onChange={(showLyrics) => setSettings((current) => ({ ...current, showLyrics }))} label="Lyrics" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Rows & sections                                                      */
/* ------------------------------------------------------------------ */

function Row({ label, labelId, hint, children }: { label: ReactNode; labelId: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="setting-copy">
        <span className="setting-label" id={labelId}>{label}</span>
        {hint && <span className="setting-hint">{hint}</span>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="setting-section" aria-labelledby={id}>
      <h3 id={id} className="setting-section-title">{title}</h3>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Loop editor                                                          */
/* ------------------------------------------------------------------ */

// LoopEditor lives in Playback.tsx (C2: loop logic, RF2/RV17).

/* ------------------------------------------------------------------ */
/* Full screen (M22)                                                    */
/* ------------------------------------------------------------------ */

function useFullscreen() {
  return useSyncExternalStore(
    (onChange) => {
      document.addEventListener("fullscreenchange", onChange);
      return () => document.removeEventListener("fullscreenchange", onChange);
    },
    () => document.fullscreenElement !== null,
    () => false,
  );
}

function FullscreenButton() {
  const active = useFullscreen();
  if (typeof document === "undefined" || !document.fullscreenEnabled) return null;
  return (
    <button className="button settings-action" type="button" aria-pressed={active}
      onClick={() => { if (active) void document.exitFullscreen(); else void document.documentElement.requestFullscreen().catch(() => {}); }}>
      {active ? <Minimize {...ICON} /> : <Maximize {...ICON} />}<span>{active ? "Exit full screen" : "Full screen"}</span>
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Panels                                                               */
/* ------------------------------------------------------------------ */

export type SettingsPanelProps = {
  playback: TransportController;
  track: ScoreTrack;
  settings: ReaderSettings;
  setSettings: SetSettings;
  hasLyrics: boolean;
  onOpenHelp: () => void;
  /** Show the volume row (hidden on phones, which have hardware volume). */
  showVolume: boolean;
  /** Device preferences (keep screen on, keyboard shortcuts); rows hidden when absent. */
  preferences?: PreferencesState;
  /** Show the View section (false where the expanded settings row already shows it, RV5). Default true. */
  showView?: boolean;
  /** Show Reading key / Print in "More" (false where the settings row has them). Default true. */
  showPageActions?: boolean;
  /**
   * Compact tier only: the open song. Adds Share link, Open another song and
   * Open on Songsterr to "More", since the phone header scrolls away (RF15, RV15).
   */
  song?: { title: string; sourceUrl: string };
  /** Builds the link for "Share link" (live playhead, speed, loop). */
  getShareUrl?: () => string;
  /** Close the surface hosting the panel (before handing focus elsewhere). */
  onCloseSettings?: () => void;
};

/** Everything set once per song or practice session (M3, M19, F18). */
export function SettingsPanel({
  playback, track, settings, setSettings, hasLyrics, onOpenHelp, showVolume, preferences,
  showView = true, showPageActions = true, song, getShareUrl, onCloseSettings,
}: SettingsPanelProps) {
  const id = useId();
  const percussion = track.isPercussion;
  return (
    <div className="settings-panel">
      <Section title="Practice">
        <Row label="Speed" labelId={`${id}-speed`} hint={playback.speed !== 1 ? "Pitch stays the same" : undefined}>
          <SpeedStepper playback={playback} labelledBy={`${id}-speed`} />
        </Row>
        <LoopEditor playback={playback} track={track} />
        <Switch checked={playback.countIn} onChange={playback.setCountIn} label="Count-in" description="One bar of clicks before playback starts" />
        <Switch checked={playback.follow} onChange={playback.setFollow} label="Follow playback" description="Keep the playing line in view (F)" />
        {playback.setMetronome && (
          <Switch checked={playback.metronome ?? false} onChange={playback.setMetronome} label="Click track" description="A click on every beat while playing" />
        )}
        {showVolume && (
          <Row label="Volume" labelId={`${id}-volume`}>
            <VolumeControl playback={playback} />
          </Row>
        )}
      </Section>
      {showView && <Section title="View">
        <Row label="Transpose" labelId={`${id}-transpose`} hint={percussion ? "Not used for drums" : settings.transpose === 0 ? "Original pitch" : "Semitones"}>
          <TransposeControl settings={settings} setSettings={setSettings} labelledBy={`${id}-transpose`} disabled={percussion} />
        </Row>
        <Row label="Accidentals" labelId={`${id}-accidentals`}>
          <AccidentalControl settings={settings} setSettings={setSettings} labelledBy={`${id}-accidentals`} />
        </Row>
        <Row label="Note size" labelId={`${id}-zoom`}>
          <ZoomControl settings={settings} setSettings={setSettings} labelledBy={`${id}-zoom`} />
        </Row>
        {hasLyrics && <Switch checked={settings.showLyrics} onChange={(showLyrics) => setSettings((current) => ({ ...current, showLyrics }))} label="Lyrics" description="Show words under their notes" />}
      </Section>}
      {preferences && (
        <Section title="Device">
          {"wakeLock" in navigator && (
            <Switch checked={keepAwakeEnabled(preferences.preferences)} onChange={(keepAwake) => preferences.setPreferences({ keepAwake })}
              label="Keep screen on" description="While a score is open — useful on a music stand" />
          )}
          <Switch checked={preferences.preferences.shortcuts} onChange={(shortcuts) => preferences.setPreferences({ shortcuts })}
            label="Keyboard shortcuts" description="Space plays, ← → move by bar, L loops, F follows" />
          <Row label="Visual sync" labelId={`${id}-sync`} hint="Delay the cursor if it runs ahead of the sound (Bluetooth)">
            <VisualSyncControl preferences={preferences} labelledBy={`${id}-sync`} />
          </Row>
        </Section>
      )}
      <Section title="More">
        <div className="settings-actions">
          {song && <ShareAction title={`${song.title} – ${splitTrackName(track.name).part}`} getShareUrl={getShareUrl} />}
          {song && (
            <button className="button settings-action" type="button"
              onClick={() => { onCloseSettings?.(); window.requestAnimationFrame(() => openSongForm()); }}>
              <Pencil {...ICON} /><span>Change song</span>
            </button>
          )}
          {showPageActions && <button className="button settings-action" type="button" onClick={onOpenHelp}><BookOpen {...ICON} /><span>Reading key</span></button>}
          {showPageActions && <button className="button settings-action" type="button" onClick={() => window.print()}><Printer {...ICON} /><span>Print / Save PDF</span></button>}
          <FullscreenButton />
          {song && (
            <a className="button settings-action" href={song.sourceUrl} target="_blank" rel="noreferrer">
              <ExternalLink {...ICON} /><span>Songsterr<span className="sr-only"> page (opens in a new tab)</span></span>
            </a>
          )}
        </div>
        <p className="settings-footnote">Played with a {track.isPercussion ? "percussion" : "piano"} sound.</p>
      </Section>
    </div>
  );
}

/** "Share link" / "Copy link" with the same behaviour and feedback as the header button. */
function ShareAction({ title, getShareUrl }: { title: string; getShareUrl?: () => string }) {
  const { state, share, nativeShare, label, announcement } = useShareLink({ getShareUrl, title });
  return (
    <>
      <button className="button settings-action" type="button" onClick={() => void share()}>
        {state === "copied" ? <Check {...ICON} /> : nativeShare ? <Share2 {...ICON} /> : <Link2 {...ICON} />}
        <span>{state === "idle" ? (nativeShare ? "Share link" : "Copy link") : label}</span>
      </button>
      <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
    </>
  );
}

/** Compact tier: where you are and how to get elsewhere (opened from the bar readout). */
export function PositionPanel({ playback, track, onJump, onDone, fieldRef }: {
  playback: TransportController;
  track: ScoreTrack;
  onJump: (measure: number) => void;
  onDone: () => void;
  /** The bar field: the sheet's initial focus, so typing a bar is immediate (RF21). */
  fieldRef?: RefObject<HTMLInputElement | null>;
}) {
  const firstNote = playback.firstNoteMeasure;
  const firstBar = track.measures[0]?.number ?? 1;
  return (
    <div className="settings-panel position-panel">
      <div className="position-top">
        <BarField playback={playback} track={track} inputRef={fieldRef} onJump={(measure) => { onJump(measure); onDone(); }} />
        <div className="position-steps"><StepBarButtons playback={playback} track={track} /></div>
      </div>
      <SeekSlider playback={playback} track={track} />
      <div className="settings-actions position-actions">
        <button className="button settings-action" type="button" disabled={firstNote === null}
          onClick={() => { if (firstNote !== null) { onJump(firstNote); onDone(); } }}>
          <ArrowDownToLine {...ICON} /><span>{firstNote === null ? "No notes in this part" : `First note · bar ${firstNote}`}</span>
        </button>
        {firstNote !== firstBar && (
          <button className="button settings-action" type="button"
            onClick={() => { onJump(firstBar); onDone(); }}>
            <SkipBack {...ICON} /><span>Back to bar {firstBar}</span>
          </button>
        )}
      </div>
    </div>
  );
}
