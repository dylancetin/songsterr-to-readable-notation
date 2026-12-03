import { useCallback, useEffect, useState } from "react";
import type { TrackGroup } from "../shared/track-info";
import { useLayoutTier } from "./useLayoutTier";
import type { LayoutTier } from "./useLayoutTier";

/** "all" or one instrument family (F17). */
export type TrackFilter = "all" | TrackGroup;

const COLLAPSED_KEY = "noteline:parts-collapsed";

function readCollapsed() {
  try { return window.localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; }
}

/**
 * UI state for the parts list: filter, search, and where the list lives.
 *  - expanded tier: a docked sidebar the user can collapse (persisted).
 *  - medium / compact: an overlay (slide-over / bottom sheet) toggled by `open`.
 */
export function useTrackPickerState() {
  const tier: LayoutTier = useLayoutTier();
  const [filter, setFilter] = useState<TrackFilter>("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsedState] = useState(readCollapsed);

  // Overlay state is meaningless once the sidebar docks again.
  useEffect(() => { if (tier === "expanded") setOpen(false); }, [tier]);

  const setCollapsed = useCallback((value: boolean) => {
    setCollapsedState(value);
    try { window.localStorage.setItem(COLLAPSED_KEY, value ? "1" : "0"); } catch { /* private mode */ }
  }, []);

  /** Show the parts list wherever it lives in this tier. */
  const openParts = useCallback(() => {
    if (tier === "expanded") setCollapsed(false);
    else setOpen(true);
  }, [tier, setCollapsed]);

  /** Clear search and filter so every part is listed. */
  const showAllTracks = useCallback(() => {
    setSearch("");
    setFilter("all");
  }, []);

  return {
    tier,
    filter,
    setFilter,
    search,
    setSearch,
    /** Overlay open (medium / compact tiers). */
    open,
    setOpen,
    /** Docked sidebar collapsed (expanded tier). */
    collapsed,
    setCollapsed,
    /** The sidebar is docked and visible. */
    docked: tier === "expanded" && !collapsed,
    openParts,
    showAllTracks,
  };
}

export type TrackPickerState = ReturnType<typeof useTrackPickerState>;
