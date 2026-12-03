import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { KeyboardEvent, ReactNode, RefObject } from "react";
import { LoaderCircle, PanelLeftClose, Search, X } from "lucide-react";
import type { TrackSummary } from "../shared/model";
import { TRACK_GROUP_LABELS, TRACK_GROUP_ORDER, splitTrackName, trackGroup } from "../shared/track-info";
import type { TrackGroup } from "../shared/track-info";
import type { TrackPickerState } from "../hooks/useTrackPickerState";
import { ICON, ICON_LG } from "./icons";
import { Overlay } from "./Overlay";
import { TrackIcon } from "./TrackIcon";

type TrackPickerProps = {
  /** Every part in the song, or null before a song is imported (nothing is rendered). */
  tracks: TrackSummary[] | null;
  selectedTrackId: TrackSummary["id"] | null;
  pendingTrackId: TrackSummary["id"] | null;
  picker: TrackPickerState;
  onSelect: (track: TrackSummary) => void;
};

/** Secondary line: performer and instrument, dropping the instrument when it repeats the part name. */
function secondaryLine(track: TrackSummary, part: string, performer: string | null) {
  if (track.isVocal) return performer ?? "";
  const instrument = track.instrument;
  const showInstrument = instrument && instrument.toLowerCase() !== part.toLowerCase() && !part.toLowerCase().includes(instrument.toLowerCase());
  return [performer, showInstrument ? instrument : null].filter(Boolean).join(" · ");
}

/**
 * The parts list (F17, V7, V17, M7). Where it lives depends on the tier:
 * docked collapsible sidebar (expanded), left slide-over (medium) or bottom
 * sheet (compact). The list itself is identical everywhere.
 */
export function TrackPicker({ tracks, selectedTrackId, pendingTrackId, picker, onSelect }: TrackPickerProps) {
  const selectedButton = useRef<HTMLButtonElement | null>(null);
  if (!tracks) return null;

  const count = tracks.length;
  const content = (
    <PartsList
      tracks={tracks}
      selectedTrackId={selectedTrackId}
      pendingTrackId={pendingTrackId}
      picker={picker}
      onSelect={onSelect}
      selectedRef={selectedButton}
    />
  );

  if (picker.tier === "expanded") {
    if (picker.collapsed) return null;
    return (
      <aside id="track-index" className="parts-sidebar" aria-labelledby="parts-heading">
        <div className="parts-heading">
          <h2 id="parts-heading">Parts</h2>
          <span className="parts-count">{count}</span>
          <button className="icon-button parts-collapse" type="button" aria-label="Hide parts" title="Hide parts" onClick={() => picker.setCollapsed(true)}>
            <PanelLeftClose {...ICON_LG} />
          </button>
        </div>
        {content}
      </aside>
    );
  }

  return (
    <Overlay
      key={picker.tier}
      id="track-index"
      open={picker.open}
      onClose={() => picker.setOpen(false)}
      variant={picker.tier === "compact" ? "sheet" : "slide-left"}
      title={<>Parts <span className="parts-count">{count}</span></>}
      initialFocusRef={selectedButton}
      className="parts-overlay"
    >
      {content}
    </Overlay>
  );
}

function PartsList({ tracks, selectedTrackId, pendingTrackId, picker, onSelect, selectedRef }: {
  tracks: TrackSummary[];
  selectedTrackId: TrackSummary["id"] | null;
  pendingTrackId: TrackSummary["id"] | null;
  picker: TrackPickerState;
  onSelect: (track: TrackSummary) => void;
  selectedRef: RefObject<HTMLButtonElement | null>;
}) {
  const list = useRef<HTMLDivElement | null>(null);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const filtersRef = useRef<HTMLDivElement | null>(null);
  const { filter, search: rawSearch } = picker;
  const search = rawSearch.trim().toLocaleLowerCase();

  // Keep the open part in view inside the list (without scrolling the page).
  useEffect(() => {
    const container = list.current;
    const item = selectedRef.current;
    if (!container || !item) return;
    const top = item.offsetTop; // .parts-list is position: relative (its offsetParent)
    if (top < container.scrollTop || top + item.offsetHeight > container.scrollTop + container.clientHeight) {
      container.scrollTop = Math.max(0, top - container.clientHeight / 3);
    }
  }, [selectedTrackId, selectedRef, picker.open]);

  // Fade a chip-row edge only where chips are hidden past it (RV10).
  useLayoutEffect(() => {
    const element = filtersRef.current;
    if (!element) return;
    const update = () => {
      const max = element.scrollWidth - element.clientWidth;
      const start = element.scrollLeft > 1;
      const end = element.scrollLeft < max - 1;
      const overflow = max <= 1 ? "" : start && end ? "both" : start ? "start" : end ? "end" : "";
      if (overflow) element.dataset.overflow = overflow;
      else delete element.dataset.overflow;
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => {
      element.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [tracks.length, picker.tier]);

  const entries = useMemo(() => tracks.map((track) => {
    const { part, performer } = splitTrackName(track.name);
    return { track, part, performer, group: trackGroup(track), secondary: secondaryLine(track, part, performer) };
  }), [tracks]);

  const groupsPresent = useMemo(() => TRACK_GROUP_ORDER.filter((group) => entries.some((entry) => entry.group === group)), [entries]);
  const activeFilter = filter !== "all" && groupsPresent.includes(filter) ? filter : "all";
  const visible = entries.filter((entry) =>
    (activeFilter === "all" || entry.group === activeFilter) &&
    (!search || `${entry.track.name} ${entry.track.instrument} ${TRACK_GROUP_LABELS[entry.group]}`.toLocaleLowerCase().includes(search)));
  const grouped = groupsPresent
    .map((group) => ({ group, items: visible.filter((entry) => entry.group === group) }))
    .filter((section) => section.items.length > 0);
  const showGroupHeadings = activeFilter === "all" && groupsPresent.length > 1;

  function items() {
    return Array.from(list.current?.querySelectorAll<HTMLButtonElement>(".track-item") ?? []);
  }

  function onListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = items();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    let next: number | null = null;
    if (event.key === "ArrowDown") next = Math.min(buttons.length - 1, index + 1);
    else if (event.key === "ArrowUp") next = index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = buttons.length - 1;
    if (next === null) return;
    event.preventDefault();
    if (next < 0) searchInput.current?.focus();
    else buttons[next]?.focus();
  }

  function onSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      const first = visible[0];
      if (first) onSelect(first.track);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      items()[0]?.focus();
    } else if (event.key === "Escape" && rawSearch) {
      // First Escape clears the search; the next one closes the overlay.
      event.preventDefault();
      event.stopPropagation();
      picker.setSearch("");
    }
  }

  let filterChips: ReactNode = null;
  if (groupsPresent.length > 1) {
    filterChips = (
      <div ref={filtersRef} className="parts-filters" role="group" aria-label="Show parts">
        <button type="button" className="parts-filter" aria-pressed={activeFilter === "all"} onClick={() => picker.setFilter("all")}>All</button>
        {groupsPresent.map((group) => (
          <button key={group} type="button" className="parts-filter" aria-pressed={activeFilter === group} onClick={() => picker.setFilter(group as TrackGroup)}>
            {TRACK_GROUP_LABELS[group]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="parts">
      <div className="parts-tools">
        <label className="field parts-search">
          <Search {...ICON} />
          <span className="sr-only">Find a part</span>
          <input
            ref={searchInput}
            type="search"
            value={rawSearch}
            placeholder="Find a part"
            enterKeyHint="search"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => picker.setSearch(event.target.value)}
            onKeyDown={onSearchKeyDown}
            aria-describedby="parts-match-count"
          />
          {rawSearch && (
            <button className="icon-button" type="button" aria-label="Clear search" onClick={() => { picker.setSearch(""); searchInput.current?.focus(); }}>
              <X {...ICON} />
            </button>
          )}
        </label>
        {filterChips}
        <p id="parts-match-count" className="parts-match" aria-live="polite">
          {search || activeFilter !== "all" ? `${visible.length} of ${tracks.length} parts` : ""}
        </p>
      </div>
      <div ref={list} className="parts-list" onKeyDown={onListKeyDown}>
        {grouped.map(({ group, items: groupItems }) => (
          <section key={group} className="parts-group" aria-label={showGroupHeadings ? undefined : TRACK_GROUP_LABELS[group]} aria-labelledby={showGroupHeadings ? `parts-group-${group}` : undefined}>
            {showGroupHeadings && <h3 id={`parts-group-${group}`} className="parts-group-title">{TRACK_GROUP_LABELS[group]}</h3>}
            <ul>
              {groupItems.map(({ track, part, secondary }) => {
                const selected = track.id === selectedTrackId;
                const pending = track.id === pendingTrackId;
                return (
                  <li key={track.id}>
                    <button
                      ref={selected ? selectedRef : undefined}
                      className={`track-item${selected ? " is-selected" : ""}`}
                      type="button"
                      aria-current={selected ? "true" : undefined}
                      aria-busy={pending || undefined}
                      title={track.name}
                      onClick={() => onSelect(track)}
                    >
                      <span className="track-icon"><TrackIcon track={track} /></span>
                      <span className="track-copy">
                        <span className="track-name">{part}</span>
                        {secondary && <span className="track-secondary">{secondary}</span>}
                      </span>
                      {pending && <LoaderCircle className="spin track-state" {...ICON} />}
                      {selected && !pending && <span className="sr-only">(open)</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {visible.length === 0 && (
          <div className="parts-empty">
            <p>{search ? `No part matches “${rawSearch.trim()}”.` : "No parts in this group."}</p>
            <button className="text-button" type="button" onClick={picker.showAllTracks}>Show all parts</button>
          </div>
        )}
      </div>
    </div>
  );
}
