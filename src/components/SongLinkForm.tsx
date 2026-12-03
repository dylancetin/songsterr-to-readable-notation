import { useEffect, useRef, useState } from "react";
import type { ClipboardEvent, FormEvent, KeyboardEvent, ReactNode } from "react";
import { ArrowRight, CircleAlert, ClipboardPaste, ExternalLink, Link as LinkIcon, LoaderCircle, X } from "lucide-react";
import { parseSongLink, songsterrSearchUrl } from "../shared/reader-location";
import { ICON } from "./icons";


export type SongLinkMessage = {
  tone: "error" | "hint";
  text: ReactNode;
  /** Plain text the user typed: offer "Search Songsterr for …". */
  query?: string;
  onRetry?: () => void;
  /** Technical detail behind a "Details" disclosure. */
  detail?: string | null;
};

type SongLinkFormProps = {
  /** id of the <input>; the message gets `${id}-message`. */
  id: string;
  variant: "hero" | "header";
  value: string;
  onChange: (value: string) => void;
  /** Submit the value (also called on paste-and-go). */
  onSubmit: (value: string) => void;
  busy: boolean;
  message: SongLinkMessage | null;
  autoFocus?: boolean;
  submitLabel?: string;
  busyLabel?: string;
  onCancelBusy?: () => void;
  onEscape?: () => void;
  /** Shown under the field while it is focused and empty (header: recent songs). */
  emptyPopover?: ReactNode;
  label?: string;
  placeholder?: string;
  /** Shorter placeholder for narrow fields (phones), so it never truncates. */
  compactPlaceholder?: string;
};

function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

function useCanPaste() {
  const [canPaste, setCanPaste] = useState(false);
  useEffect(() => {
    const coarse = window.matchMedia("(pointer: coarse)");
    const update = () => setCanPaste(coarse.matches && typeof navigator.clipboard?.readText === "function");
    update();
    coarse.addEventListener("change", update);
    return () => coarse.removeEventListener("change", update);
  }, []);
  return canPaste;
}

/**
 * The Songsterr link field used on the start screen and in the header.
 * - selects everything on focus, so a paste always replaces (F4)
 * - pasting a recognisable song link imports straight away (F4)
 * - accepts share-sheet text / links without https (F5, via parseSongLink)
 * - a Paste button on touch devices when the field is empty (M24)
 * - errors render under the field without moving anything (V13)
 */
export function SongLinkForm({
  id, variant, value, onChange, onSubmit, busy, message, autoFocus = false,
  submitLabel = "Open song", busyLabel = "Opening…", onCancelBusy, onEscape, emptyPopover,
  label = "Songsterr song link", placeholder = "Paste a Songsterr song link", compactPlaceholder,
}: SongLinkFormProps) {
  const narrow = useMediaQuery("(max-width: 519px)");
  const input = useRef<HTMLInputElement | null>(null);
  const justFocused = useRef(false);
  const canPaste = useCanPaste();
  const [focusWithin, setFocusWithin] = useState(false);
  const [pasteFailed, setPasteFailed] = useState(false);
  const messageId = `${id}-message`;
  const isError = message?.tone === "error";

  useEffect(() => {
    if (!autoFocus) return;
    // Don't pop the on-screen keyboard on touch devices unless the user asked (header form).
    if (variant === "hero" && window.matchMedia("(pointer: coarse)").matches) return;
    input.current?.focus({ preventScroll: true });
  }, [autoFocus, variant]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    onSubmit(value);
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text");
    const link = parseSongLink(text);
    if (!link.ok || busy) return;
    event.preventDefault();
    onChange(link.url);
    onSubmit(link.url);
  }

  async function pasteFromClipboard() {
    setPasteFailed(false);
    try {
      const text = await navigator.clipboard.readText();
      onChange(text.trim());
      if (parseSongLink(text).ok) onSubmit(text);
      else input.current?.focus();
    } catch {
      setPasteFailed(true);
      input.current?.focus();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape" && onEscape) {
      event.preventDefault();
      onEscape();
    }
  }

  const showPaste = canPaste && value.trim() === "" && !busy;
  const shownMessage: SongLinkMessage | null = message ??
    (pasteFailed ? { tone: "hint", text: "Couldn't read the clipboard. Long-press the field and choose Paste." } : null);

  return (
    <form
      className={`song-link-form song-link-form-${variant}`}
      onSubmit={handleSubmit}
      onFocus={() => setFocusWithin(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusWithin(false);
      }}
      noValidate
      aria-busy={busy || undefined}
    >
      <label className="sr-only" htmlFor={id}>{label}</label>
      <div className="song-link-row">
        <div className={`field song-link-field${isError ? " has-error" : ""}`} onClick={() => input.current?.focus()}>
          <LinkIcon {...ICON} />
          <input
            ref={input}
            id={id}
            type="text"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            value={value}
            placeholder={narrow && compactPlaceholder ? compactPlaceholder : placeholder}
            onChange={(event) => onChange(event.target.value)}
            onFocus={(event) => {
              justFocused.current = true;
              event.currentTarget.select();
            }}
            onMouseUp={(event) => {
              // Keep the select-all from focus instead of collapsing to a caret.
              if (justFocused.current) event.preventDefault();
              justFocused.current = false;
            }}
            onBlur={() => { justFocused.current = false; }}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            aria-invalid={isError || undefined}
            aria-describedby={shownMessage ? messageId : undefined}
          />
          {showPaste && (
            <button className="button button-quiet song-link-paste" type="button" onClick={() => void pasteFromClipboard()}>
              <ClipboardPaste {...ICON} />
              Paste
            </button>
          )}
        </div>
        <button
          className="button button-primary song-link-submit"
          type="submit"
          aria-label={busy ? busyLabel : submitLabel}
          disabled={!busy && value.trim() === ""}
        >
          {busy ? (
            <>
              <LoaderCircle className="spin" {...ICON} />
              <span>{busyLabel}</span>
            </>
          ) : (
            <>
              <span>{submitLabel}</span>
              <ArrowRight {...ICON} />
            </>
          )}
        </button>
        {busy && onCancelBusy && (
          <button className="text-button song-link-cancel" type="button" onClick={onCancelBusy}>Cancel</button>
        )}
      </div>
      {shownMessage ? (
        <div id={messageId} className={`song-link-message is-${shownMessage.tone}`} role={shownMessage.tone === "error" ? "alert" : undefined}>
          {shownMessage.tone === "error" && <CircleAlert size={14} strokeWidth={1.75} aria-hidden="true" />}
          <span className="song-link-message-text">
            {shownMessage.query ? (
              <>
                That isn’t a Songsterr link.{" "}
                <a className="text-button" href={songsterrSearchUrl(shownMessage.query)} target="_blank" rel="noreferrer">
                  Find “{shownMessage.query.length > 32 ? `${shownMessage.query.slice(0, 32)}…` : shownMessage.query}” on Songsterr
                  <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                , then copy the song’s address.
              </>
            ) : shownMessage.text}
            {shownMessage.onRetry && (
              <>
                {" "}
                <button className="text-button" type="button" onClick={shownMessage.onRetry}>Try again</button>
              </>
            )}
            {shownMessage.detail && (
              <details className="song-link-detail">
                <summary>Details</summary>
                <code>{shownMessage.detail}</code>
              </details>
            )}
          </span>
        </div>
      ) : (
        focusWithin && value.trim() === "" && emptyPopover ? <div className="song-link-popover">{emptyPopover}</div> : null
      )}
    </form>
  );
}

/** Close button used by the header form. */
export function CloseFormButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button className="icon-button" type="button" aria-label={label} onClick={onClick}>
      <X {...ICON} />
    </button>
  );
}
