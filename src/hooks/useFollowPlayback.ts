/**
 * Follow-scroll, reading anchor and page turns (F1, S1, M1, M10, M13, M20, F10).
 *
 * Relies only on the score DOM contract (shared/playback-contract.ts):
 * `.score-system` lines containing elements with `data-first-measure` /
 * `data-last-measure` (id `measure-N`), plus the `--chrome-top` /
 * `--chrome-bottom` CSS variables on :root for the pinned chrome.
 *
 * Rules:
 *  - While playing with follow on, scroll once per *line* change: the playing
 *    line moves to the top of the reading area so the next lines are visible.
 *  - Explicit navigation (Play, seek, bar field, keys) re-attaches follow and
 *    reveals the playhead only if it is not already fully visible (clicking a
 *    bar never moves the page).
 *  - Any user scroll while playing detaches follow and shows the
 *    "Back to bar N" pill; it re-attaches by itself when the playing line comes
 *    back into view, on the pill, or on the next navigation.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MEASURE_FIRST_ATTR, MEASURE_LAST_ATTR } from "../shared/playback-contract";
import type { PlaybackStatus, Playhead } from "../shared/playback-contract";

/* ---------------- DOM helpers (contract only) ---------------- */

const SYSTEM_SELECTOR = ".score-system";

function cssPixels(name: string): number {
  const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(value) ? value : 0;
}

/** The visible part of the viewport between the pinned chrome, in client coordinates. */
export function readingArea(): { top: number; bottom: number; height: number } {
  const top = cssPixels("--chrome-top") + 8;
  const bottom = window.innerHeight - cssPixels("--chrome-bottom") - 8;
  return { top, bottom, height: Math.max(1, bottom - top) };
}

/** Resolve any bar number (including bars inside a multi-bar rest) to its element. */
export function measureElement(measure: number): Element | null {
  const direct = document.getElementById(`measure-${measure}`);
  if (direct) return direct;
  for (const element of document.querySelectorAll(`[${MEASURE_FIRST_ATTR}]`)) {
    const first = Number(element.getAttribute(MEASURE_FIRST_ATTR));
    const last = Number(element.getAttribute(MEASURE_LAST_ATTR) ?? first);
    if (measure >= first && measure <= last) return element;
  }
  return null;
}

function systemOf(measure: number): Element | null {
  return measureElement(measure)?.closest(SYSTEM_SELECTOR) ?? null;
}

function allSystems(): Element[] {
  return [...document.querySelectorAll(SYSTEM_SELECTOR)];
}

/** First and last bar shown on a line. */
export function systemRange(system: Element): { first: number; last: number } | null {
  let first = Infinity;
  let last = -Infinity;
  let elements = [...system.querySelectorAll(`[${MEASURE_FIRST_ATTR}]`)];
  // Fallback for renderers that only set ids (id="measure-N").
  if (elements.length === 0) elements = [...system.querySelectorAll("[id^='measure-']")];
  for (const element of elements) {
    const a = Number(element.getAttribute(MEASURE_FIRST_ATTR) ?? element.id.replace("measure-", ""));
    const b = Number(element.getAttribute(MEASURE_LAST_ATTR) ?? a);
    if (Number.isFinite(a)) first = Math.min(first, a);
    if (Number.isFinite(b)) last = Math.max(last, b);
  }
  return Number.isFinite(first) && Number.isFinite(last) ? { first, last } : null;
}

/** Bars on the line that contains `measure`. */
export function lineRangeOf(measure: number): { first: number; last: number } | null {
  const system = systemOf(measure);
  return system ? systemRange(system) : null;
}

/** First bar of the line `delta` lines away from the one containing `measure`. */
export function lineStepMeasure(measure: number, delta: number): number | null {
  const systems = allSystems();
  const current = systemOf(measure);
  const index = current ? systems.indexOf(current) : -1;
  if (index < 0) return null;
  const target = systems[Math.min(systems.length - 1, Math.max(0, index + delta))];
  return target ? systemRange(target)?.first ?? null : null;
}

/**
 * The box a line actually occupies on screen: the `.score-system` element plus
 * any bar content that overflows it (bar numbers, markers drawn above).
 */
function lineRect(system: Element): { top: number; bottom: number; height: number } {
  const box = system.getBoundingClientRect();
  let top = box.top;
  let bottom = box.bottom;
  for (const element of system.querySelectorAll(`[${MEASURE_FIRST_ATTR}], [id^='measure-']`)) {
    const rect = element.getBoundingClientRect();
    if (rect.height === 0) continue;
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }
  return { top, bottom, height: bottom - top };
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/* Scrolls we start ourselves must not count as the user scrolling away. */
let programmaticUntil = 0;
let programmaticTimer: number | null = null;
function markProgrammatic(ms: number) {
  programmaticUntil = Math.max(programmaticUntil, performance.now() + ms);
  if (programmaticTimer !== null) window.clearTimeout(programmaticTimer);
  programmaticTimer = window.setTimeout(() => { programmaticTimer = null; }, ms);
}
function isProgrammaticScroll(): boolean {
  return performance.now() < programmaticUntil;
}
/* When the user last scrolled the page themselves (wheel, touch, keys, scrollbar). */
let lastUserScrollAt = 0;

function scrollToY(top: number, smooth: boolean) {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const target = Math.max(0, Math.min(max, Math.round(top)));
  if (Math.abs(target - window.scrollY) < 2) return;
  const animate = smooth && !prefersReducedMotion();
  markProgrammatic(animate ? 900 : 150);
  window.scrollTo({ top: target, behavior: animate ? "smooth" : "auto" });
}

/** Put a line at the top of the reading area. */
function scrollSystemToTop(system: Element, smooth = true) {
  const area = readingArea();
  scrollToY(window.scrollY + lineRect(system).top - area.top, smooth);
}

function fullyVisible(element: Element): boolean {
  const rect = lineRect(element);
  const area = readingArea();
  return rect.top >= area.top - 2 && rect.bottom <= area.bottom + 2;
}

function partlyVisible(element: Element): boolean {
  const rect = lineRect(element);
  const area = readingArea();
  return rect.bottom > area.top + 8 && rect.top < area.bottom - 8;
}

/** Reveal a bar: scroll its line to the top only when it is not fully visible. */
export function revealMeasure(measure: number, smooth = true): boolean {
  const system = systemOf(measure);
  if (!system) return false;
  if (!fullyVisible(system)) scrollSystemToTop(system, smooth);
  return true;
}

/**
 * Smart start: when the first line of the score is out of view, the first bar
 * of the topmost fully visible line; null when the top of the score is visible.
 */
export function firstVisibleStartMeasure(): number | null {
  const systems = allSystems();
  const area = readingArea();
  const first = systems[0];
  if (!first || first.getBoundingClientRect().top >= area.top - 4) return null;
  const visible = systems.find((system) => system.getBoundingClientRect().top >= area.top - 4 && system.getBoundingClientRect().top < area.bottom);
  return visible ? systemRange(visible)?.first ?? null : null;
}

/**
 * RF5: `firstVisibleStartMeasure()` kept current while the reader scrolls, so
 * the Play label can say where smart start will begin *before* Play is pressed.
 * Only tracked while `active` (a score is open and the playhead is untouched);
 * re-measured when the layout changes (`layoutKey`).
 */
export function useVisibleStartMeasure(active: boolean, layoutKey: string | null): number | null {
  const [measure, setMeasure] = useState<number | null>(null);
  useEffect(() => {
    if (!active) { setMeasure(null); return; }
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const next = firstVisibleStartMeasure();
      setMeasure((current) => (current === next ? current : next));
    };
    const schedule = () => { if (frame === null) frame = window.requestAnimationFrame(update); };
    update();
    // The score measures itself after mount (fonts, width); look again once it settles.
    const timers = [120, 600].map((ms) => window.setTimeout(schedule, ms));
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      timers.forEach((timer) => window.clearTimeout(timer));
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [active, layoutKey]);
  return measure;
}

/** Page turn aligned to lines (PageDown / pedal): the first line not fully visible becomes the top line. */
export function turnPage(direction: 1 | -1) {
  const systems = allSystems();
  if (systems.length === 0) {
    window.scrollBy({ top: direction * window.innerHeight * 0.85 });
    return;
  }
  const area = readingArea();
  if (direction > 0) {
    const next = systems.find((system) => system.getBoundingClientRect().bottom > area.bottom + 2);
    if (next) scrollSystemToTop(next);
    else scrollToY(document.documentElement.scrollHeight, true);
    return;
  }
  // Back one screen, then snap to the first line that starts inside it.
  const targetTop = area.top - area.height;
  const previous = systems.find((system) => system.getBoundingClientRect().top >= targetTop - 2);
  if (previous && previous.getBoundingClientRect().top < area.top - 2) scrollSystemToTop(previous);
  else scrollToY(0, true);
}

/** Scroll by whole lines (↑/↓). */
export function scrollLines(delta: number) {
  const systems = allSystems();
  if (systems.length === 0) return;
  const area = readingArea();
  let index = systems.findIndex((system) => system.getBoundingClientRect().top >= area.top - 4);
  if (index < 0) index = systems.length - 1;
  const target = systems[Math.min(systems.length - 1, Math.max(0, index + delta))];
  if (target === systems[0] && delta < 0) scrollToY(0, true);
  else if (target) scrollSystemToTop(target);
}

/** A modal sheet (parts, settings, reading key on phones) covers the score: don't scroll under it. */
function modalOpen(): boolean {
  if (document.querySelector("dialog[open][aria-modal='true']")) return true;
  try {
    return document.querySelector("dialog:modal") !== null;
  } catch {
    return false; // :modal unsupported
  }
}

/* ---------------- Follow hook ---------------- */

export type FollowPillState = { measure: number; direction: "up" | "down" } | null;

export type FollowState = {
  /** The reader scrolled away while playing; auto-scroll is paused. */
  detached: boolean;
  /** "Back to bar N" pill to show (only while detached and the playing bar is off screen). */
  pill: FollowPillState;
  /** Scroll to the playing line and re-attach. */
  returnToPlayhead: () => void;
  /** Pause auto-scroll because the user navigated the page themselves. */
  detach: () => void;
};

type FollowOptions = {
  playhead: Playhead;
  status: PlaybackStatus;
  follow: boolean;
  navigationId: number;
  /** A score is rendered. */
  enabled: boolean;
  /** Don't auto-scroll (e.g. a sheet covers the score). */
  suspended?: boolean;
};

const isActive = (status: PlaybackStatus) => status === "playing" || status === "counting-in";

export function useFollowPlayback({ playhead, status, follow, navigationId, enabled, suspended = false }: FollowOptions): FollowState {
  const [detached, setDetached] = useState(false);
  const [pill, setPill] = useState<FollowPillState>(null);
  const latest = useRef({ playhead, status, follow, detached, enabled, suspended });
  latest.current = { playhead, status, follow, detached, enabled, suspended };
  const lastSystem = useRef<Element | null>(null);
  const seenNavigation = useRef(navigationId);

  // Explicit navigation: re-attach and reveal the playhead.
  useEffect(() => {
    if (seenNavigation.current === navigationId) return;
    seenNavigation.current = navigationId;
    setDetached(false);
    if (!enabled) return;
    const startedAt = performance.now();
    const frame = window.requestAnimationFrame(() => {
      const { playhead: current, suspended: hidden } = latest.current;
      if (hidden || modalOpen()) return;
      revealMeasure(current.measure);
      lastSystem.current = systemOf(current.measure);
    });
    // Web fonts and score re-measuring can shift the page after the first reveal
    // (notably right after a song opens). Hold the target unless the user has scrolled since.
    const settle = () => {
      const { playhead: current, suspended: hidden } = latest.current;
      if (hidden || modalOpen() || lastUserScrollAt > startedAt || isProgrammaticScroll()) return;
      const system = systemOf(current.measure);
      if (system && !fullyVisible(system)) scrollSystemToTop(system, false);
    };
    const timers = [400, 1000].map((ms) => window.setTimeout(settle, ms));
    return () => {
      window.cancelAnimationFrame(frame);
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [navigationId, enabled]);

  // Natural progression while playing: one scroll per line change.
  useEffect(() => {
    if (!enabled || !isActive(status)) {
      if (!isActive(status)) lastSystem.current = null;
      return;
    }
    const system = systemOf(playhead.measure);
    if (!system || system === lastSystem.current) return;
    lastSystem.current = system;
    if (!follow || suspended || modalOpen()) return;
    if (detached) {
      if (!partlyVisible(system)) return;
      setDetached(false);
    }
    const rect = lineRect(system);
    const area = readingArea();
    const wellPlaced = rect.top >= area.top - 2 && rect.top <= area.top + area.height * 0.35 && rect.bottom <= area.bottom;
    if (!wellPlaced) scrollSystemToTop(system);
  }, [playhead.measure, status, follow, detached, enabled, suspended]);

  // Re-attach whenever playback (re)starts.
  useEffect(() => {
    if (status === "counting-in" || status === "loading") setDetached(false);
  }, [status]);

  const detach = useCallback(() => {
    const current = latest.current;
    if (current.enabled && current.follow && isActive(current.status)) setDetached(true);
  }, []);

  // The user scrolling while playing detaches follow.
  useEffect(() => {
    if (!enabled) return;
    let lastY = window.scrollY;
    const onUserGesture = () => {
      lastUserScrollAt = performance.now();
      detach();
    };
    const onScroll = () => {
      const delta = Math.abs(window.scrollY - lastY);
      lastY = window.scrollY;
      if (!isProgrammaticScroll() && delta > 4) onUserGesture();
    };
    const onKey = (event: KeyboardEvent) => {
      if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "].includes(event.key)) lastUserScrollAt = performance.now();
      if (["PageUp", "PageDown", "Home", "End"].includes(event.key) && !event.defaultPrevented) detach();
    };
    window.addEventListener("wheel", onUserGesture, { passive: true });
    window.addEventListener("touchmove", onUserGesture, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("wheel", onUserGesture);
      window.removeEventListener("touchmove", onUserGesture);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("keydown", onKey);
    };
  }, [enabled, detach]);

  // Where is the playing bar relative to the reading area? (drives the pill)
  useEffect(() => {
    if (!enabled || !detached || !isActive(status)) {
      setPill(null);
      return;
    }
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const element = measureElement(latest.current.playhead.measure);
      if (!element) return setPill(null);
      const rect = element.getBoundingClientRect();
      const area = readingArea();
      const measure = latest.current.playhead.measure;
      const next: FollowPillState = rect.bottom < area.top + 8 ? { measure, direction: "up" }
        : rect.top > area.bottom - 8 ? { measure, direction: "down" } : null;
      setPill((current) => (current?.measure === next?.measure && current?.direction === next?.direction ? current : next));
    };
    const schedule = () => { if (frame === null) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [enabled, detached, status, playhead.measure]);

  const returnToPlayhead = useCallback(() => {
    setDetached(false);
    const system = systemOf(latest.current.playhead.measure);
    if (system) {
      scrollSystemToTop(system);
      lastSystem.current = system;
    }
  }, []);

  return { detached, pill, returnToPlayhead, detach };
}

/* ---------------- Reading anchor (keep place across reflows) ---------------- */

type AnchorOptions = {
  /** Changes whenever the score reflows (part, zoom, lyrics, transpose …). */
  layoutKey: string | null;
  /** Identity of the song: a new song starts at the top instead. */
  songKey: string | null;
  /** Skip restoring (e.g. follow is about to scroll anyway). */
  skip?: boolean;
};

/**
 * M13 / F10: remember which line is at the top of the reading area and keep
 * it there when the score reflows (zoom, lyrics, part switch, rotation).
 */
export function useReadingAnchor({ layoutKey, songKey, skip = false }: AnchorOptions) {
  const anchor = useRef<{ measure: number; offset: number; songKey: string | null } | null>(null);
  const previous = useRef<{ layoutKey: string | null; songKey: string | null }>({ layoutKey, songKey });
  const skipRef = useRef(skip);
  skipRef.current = skip;

  const record = useCallback(() => {
    const area = readingArea();
    const system = allSystems().find((candidate) => candidate.getBoundingClientRect().bottom > area.top + 4);
    const range = system ? systemRange(system) : null;
    if (!system || !range) return;
    anchor.current = { measure: range.first, offset: system.getBoundingClientRect().top - area.top, songKey: previous.current.songKey };
  }, []);

  const restore = useCallback(() => {
    const saved = anchor.current;
    if (!saved || skipRef.current) return;
    const system = systemOf(saved.measure);
    if (!system) return;
    const area = readingArea();
    const offset = Math.max(saved.offset, -system.getBoundingClientRect().height);
    scrollToY(window.scrollY + system.getBoundingClientRect().top - area.top - offset, false);
  }, []);

  useEffect(() => {
    let frame: number | null = null;
    const onScroll = () => {
      if (frame === null) frame = window.requestAnimationFrame(() => { frame = null; record(); });
    };
    let resizeFrame: number | null = null;
    const onResize = () => {
      if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
      resizeFrame = window.requestAnimationFrame(() => { resizeFrame = null; restore(); });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      if (resizeFrame !== null) window.cancelAnimationFrame(resizeFrame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, [record, restore]);

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = { layoutKey, songKey };
    if (before.layoutKey === layoutKey) return;
    if (before.songKey !== songKey) {
      // A different song opens at the top (a bar in the link is revealed separately).
      anchor.current = null;
      if (before.songKey !== null && songKey !== null) scrollToY(0, false);
      return;
    }
    if (!anchor.current || anchor.current.songKey !== songKey) return;
    restore();
    // The score may settle after measuring its width; hold the place once more.
    const frame = window.requestAnimationFrame(() => { restore(); record(); });
    return () => window.cancelAnimationFrame(frame);
  }, [layoutKey, songKey, restore, record]);
}
