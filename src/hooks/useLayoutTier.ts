import { useSyncExternalStore } from "react";

/**
 * The three layout tiers (plan decision 3 / M5). Keep these queries in sync
 * with the @media blocks in App.css, ReaderToolbar.css, Playback.css and
 * TrackPicker.css.
 *   compact  — phones (portrait and landscape): fixed bottom transport, sheets
 *   medium   — tablets / narrow windows: one sticky transport row, slide-over parts
 *   expanded — desktop: docked collapsible parts sidebar, sticky transport row
 */
export type LayoutTier = "compact" | "medium" | "expanded";

export const COMPACT_QUERY = "(max-width: 699px), (max-height: 520px)";
export const EXPANDED_QUERY = "(min-width: 1100px) and (min-height: 521px)";
/**
 * Wide enough to dock the reading key as a column beside the score (RV4/RS1):
 * at 1280px the reader still keeps ~630px with the parts sidebar docked.
 * Narrower non-compact screens get a modal right slide-over instead.
 */
export const KEY_DOCK_QUERY = "(min-width: 1280px) and (min-height: 521px)";

function currentTier(): LayoutTier {
  if (typeof window === "undefined" || !window.matchMedia) return "expanded";
  if (window.matchMedia(COMPACT_QUERY).matches) return "compact";
  if (window.matchMedia(EXPANDED_QUERY).matches) return "expanded";
  return "medium";
}

function subscribe(onChange: () => void) {
  const queries = [COMPACT_QUERY, EXPANDED_QUERY].map((query) => window.matchMedia(query));
  for (const query of queries) query.addEventListener("change", onChange);
  return () => {
    for (const query of queries) query.removeEventListener("change", onChange);
  };
}

export function useLayoutTier(): LayoutTier {
  return useSyncExternalStore(subscribe, currentTier, () => "expanded");
}

/** Live `matchMedia(query).matches` (false where matchMedia is unavailable). */
export function useMediaQuery(query: string, serverValue = false): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : serverValue),
    () => serverValue,
  );
}

/** True on touch-first devices (used for defaults such as hiding volume). */
export function useCoarsePointer(): boolean {
  return useMediaQuery("(pointer: coarse)");
}
