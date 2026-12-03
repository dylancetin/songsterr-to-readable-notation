import { useLayoutEffect } from "react";
import type { ScoreTrack } from "../shared/model";
import { measureElement, readingArea, systemRange } from "../hooks/useFollowPlayback";
import { KEY_DOCK_QUERY, useLayoutTier, useMediaQuery } from "../hooks/useLayoutTier";
import { NotationHelpContent } from "./NotationHelp";
import { Overlay } from "./Overlay";
import type { OverlayVariant } from "./Overlay";

type ReadingKeySheetProps = {
  open: boolean;
  onClose: () => void;
  /** The open part: the key then lists only the symbols it uses (content by NotationHelp). */
  track?: ScoreTrack | null;
};

/** Class on <html> while the key is docked; App.css pads the workspace by --key-dock-w. */
export const KEY_DOCK_CLASS = "has-key-dock";

type Anchor = { measure: number; offset: number };

/** The line at the top of the reading area, and how far below the chrome it sits. */
function captureAnchor(): Anchor | null {
  const area = readingArea();
  const system = Array.from(document.querySelectorAll(".score-system")).find((line) => line.getBoundingClientRect().bottom > area.top + 4);
  const range = system ? systemRange(system) : null;
  if (!system || !range) return null;
  return { measure: range.first, offset: system.getBoundingClientRect().top - area.top };
}

/**
 * Keep `anchor`'s bar on the same spot while the score re-lays out for the new
 * width (its ResizeObserver re-renders a frame or two later), so docking or
 * undocking the key never loses your place.
 */
function holdAnchor(anchor: Anchor | null): () => void {
  const page = document.getElementById("score-page");
  if (!anchor || !page) return () => {};
  const restore = () => {
    const line = measureElement(anchor.measure)?.closest(".score-system");
    if (!line) return;
    const rect = line.getBoundingClientRect();
    const delta = rect.top - readingArea().top - Math.max(anchor.offset, -rect.height);
    if (Math.abs(delta) > 1) window.scrollTo({ top: window.scrollY + delta, behavior: "instant" });
  };
  const observer = new ResizeObserver(restore);
  observer.observe(page);
  const stop = window.setTimeout(() => observer.disconnect(), 700);
  return () => { observer.disconnect(); window.clearTimeout(stop); };
}

/** Where the reading key lives for a tier (RS1, RV4, RF14). */
export function readingKeyVariant(tier: ReturnType<typeof useLayoutTier>, dockable: boolean, hasScore: boolean): OverlayVariant {
  if (tier === "compact") return "sheet";
  return dockable && hasScore ? "dock-right" : "slide-right";
}

/**
 * The reading key, shaped per layout:
 *  - wide screens (≥1280px) with a score open: a non-modal column docked to the
 *    right. The score reflows beside it, so every bar, the note cursor and the
 *    "Reading key" toggle stay visible while you compare symbols;
 *  - medium / narrow expanded: a modal right slide-over (scrim, Escape and
 *    outside tap close), like the parts slide-over on the left;
 *  - phones: a bottom sheet.
 * Content is NotationHelpContent (owned by NotationHelp.tsx).
 */
export function ReadingKeySheet({ open, onClose, track = null }: ReadingKeySheetProps) {
  const tier = useLayoutTier();
  const dockable = useMediaQuery(KEY_DOCK_QUERY);
  const variant = readingKeyVariant(tier, dockable, track !== null);
  const docked = open && variant === "dock-right";

  // Make room for the docked column; the score reflows beside it and the line
  // you were reading stays where it was.
  useLayoutEffect(() => {
    if (!docked) return;
    const root = document.documentElement;
    let release = holdAnchor(captureAnchor());
    root.classList.add(KEY_DOCK_CLASS);
    return () => {
      release();
      release = holdAnchor(captureAnchor());
      root.classList.remove(KEY_DOCK_CLASS);
      // The hold ends on its own timer (the component may be unmounting).
    };
  }, [docked]);

  return (
    <Overlay
      key={variant}
      id="reading-key"
      open={open}
      onClose={onClose}
      variant={variant}
      title="Reading key"
      className="reading-key-overlay"
    >
      <NotationHelpContent track={track} />
    </Overlay>
  );
}
