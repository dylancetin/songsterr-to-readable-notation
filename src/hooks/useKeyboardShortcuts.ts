/**
 * Reader keyboard shortcuts (F7, S10, M20, RF1). One window listener; never
 * fires while typing (inputs, textareas, selects, contenteditable), inside a
 * *modal* dialog (its keyboard belongs to it), or with Ctrl/Alt/Meta held.
 * Element handlers that call preventDefault (e.g. the score's roving bar
 * focus) win, because this listener runs in the bubble phase.
 *
 * Space (RF1) follows one rule everywhere:
 *  - a control focused from the keyboard keeps its native activation — Tab to
 *    "Copy link", Space copies;
 *  - a control focused by a mouse click or tap does not: Space plays/pauses
 *    and the control is blurred, so "click Slower, press Space" plays instead
 *    of slowing down again.
 * "Focused by pointer" is tracked here (pointerdown → focusin), not read from
 * `:focus-visible`: Chrome turns `:focus-visible` on during the Space keydown
 * itself, so it can't tell the two cases apart at that moment.
 *
 * Single-character shortcuts (K, L, S, F, M, C, G, P, ?, [, ], -, =, 0) can be
 * turned off with the `shortcuts` preference (WCAG 2.1.4); Space, arrows,
 * Home/End and PageUp/PageDown always work.
 */
import { useEffect, useRef } from "react";
import { lineStepMeasure, scrollLines, turnPage } from "./useFollowPlayback";
import type { PlaybackEngine } from "./usePlayback";

export type ShortcutHandlers = {
  playback: PlaybackEngine;
  /** A score is open. */
  enabled: boolean;
  /** Single-character shortcuts allowed (preference). */
  characterKeys: boolean;
  onToggleHelp?: () => void;
  onCloseOverlays?: () => boolean;
  onOpenParts?: () => void;
  /** User paged the score themselves: pause auto-follow. */
  onUserScroll?: () => void;
  /** Follow-scroll state: while detached during playback, F returns to the playhead (RF16). */
  follow?: { detached: boolean; returnToPlayhead: () => void };
};

/** The documented list, for the reading key / help sheet. */
export const KEYBOARD_SHORTCUTS: { keys: string[]; action: string }[] = [
  { keys: ["Space", "K"], action: "Play / pause" },
  { keys: ["←", "→"], action: "Previous / next bar" },
  { keys: ["Shift ←", "Shift →"], action: "Previous / next line" },
  { keys: ["Home"], action: "Back to start (press again for bar 1)" },
  { keys: ["End"], action: "Last bar" },
  { keys: ["↑", "↓"], action: "Scroll one line" },
  { keys: ["Page Up", "Page Down"], action: "Turn the page (page-turner pedals too)" },
  { keys: ["L"], action: "Loop this section / clear loop" },
  { keys: ["S"], action: "Skip a long rest" },
  { keys: ["−", "+"], action: "Slower / faster (5 %, 40–125 %)" },
  { keys: ["0"], action: "Normal speed" },
  { keys: ["C"], action: "Count-in on / off" },
  { keys: ["F"], action: "Follow playback on / off (back to the playing bar when scrolled away)" },
  { keys: ["M"], action: "Mute / unmute" },
  { keys: ["G"], action: "Go to bar…" },
  { keys: ["P"], action: "Choose a part" },
  { keys: ["?"], action: "Reading key (press again to close)" },
  { keys: ["Esc"], action: "Close panels" },
];

/**
 * Which keys the focused element owns natively:
 *  - "text":       typing (all shortcuts off);
 *  - "activation": Space/Enter activate it (buttons, links, checkboxes);
 *  - "widget":     arrows *and* Space (tabs, radios, options, menu items);
 *  - "arrows":     arrows only (sliders, listboxes) — Space has no native meaning.
 */
export type KeyOwner = "text" | "activation" | "widget" | "arrows" | null;

export function ownsKeys(target: EventTarget | null): KeyOwner {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return null;
  // Bars in the score are handled here (Space = play/pause) unless the score handles the key itself.
  if (target.closest("[data-first-measure]")) return null;
  if (target.isContentEditable) return "text";
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return "text";
  if (tag === "INPUT") {
    const type = (target as HTMLInputElement).type;
    if (type === "range") return "arrows";
    if (["checkbox", "radio", "button", "submit", "reset", "color", "file", "image"].includes(type)) return "activation";
    return "text";
  }
  const role = target.getAttribute("role");
  if (role && ["textbox", "searchbox", "combobox", "spinbutton"].includes(role)) return "text";
  if (role && ["slider", "listbox", "scrollbar"].includes(role)) return "arrows";
  if (role && ["tab", "radio", "option", "menuitem", "menuitemradio", "menuitemcheckbox", "treeitem", "gridcell"].includes(role)) return "widget";
  if (tag === "BUTTON" || tag === "A" || tag === "SUMMARY" || role === "button" || role === "link" || role === "switch" || role === "checkbox") return "activation";
  return null;
}

/**
 * RF1: what Space does, from who owns the focused element and whether it was
 * focused from the keyboard.
 *  - "native": let the browser activate the control;
 *  - "toggle": play/pause;
 *  - "toggle-blur": play/pause and blur the mouse-focused control, so later
 *    keys (arrows, Space) aren't captured by it.
 */
export function spaceAction(owner: KeyOwner, keyboardFocus: boolean): "native" | "toggle" | "toggle-blur" {
  if (owner === "text") return "native";
  if (owner === "activation" || owner === "widget") return keyboardFocus ? "native" : "toggle-blur";
  if (owner === "arrows") return keyboardFocus ? "toggle" : "toggle-blur";
  return "toggle";
}

/** Focus that arrives this soon after a pointer press counts as pointer focus. */
const POINTER_FOCUS_MS = 600;

/** A modal dialog (sheet, slide-over) is open: the keyboard belongs to it. */
function modalDialogOpen(): boolean {
  if (document.querySelector("dialog[open][aria-modal='true'], [role='dialog'][aria-modal='true']")) return true;
  try {
    return document.querySelector("dialog:modal") !== null;
  } catch {
    return false; // :modal unsupported
  }
}

export function useKeyboardShortcuts(handlers: ShortcutHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    // Which element (if any) got focus from a mouse click / tap.
    let lastPointerDown = -Infinity;
    let pointerFocused: Element | null = null;
    const onPointerDown = () => { lastPointerDown = performance.now(); };
    const onFocusIn = (event: FocusEvent) => {
      pointerFocused = performance.now() - lastPointerDown < POINTER_FOCUS_MS && event.target instanceof Element ? event.target : null;
    };
    // Any keyboard navigation hands focus back to the keyboard.
    const onKeyCapture = (event: KeyboardEvent) => { if (event.key === "Tab") lastPointerDown = -Infinity; };

    const onKeyDown = (event: KeyboardEvent) => {
      const { playback, enabled, characterKeys, onToggleHelp, onCloseOverlays, onOpenParts, onUserScroll, follow } = latest.current;
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
      const owner = ownsKeys(event.target);
      if (owner === "text") return;
      const element = event.target instanceof Element ? event.target : null;
      const inReadingKey = element?.closest("#reading-key") != null;

      const key = event.key;
      // Escape belongs to the overlays (Overlay / <dialog> cancel); close the reading key
      // ourselves only if nothing else handled it.
      if (key === "Escape") {
        if (onCloseOverlays?.()) event.preventDefault();
        return;
      }
      // "?" toggles the reading key — also from inside it (RF14).
      if (key === "?" && characterKeys && onToggleHelp && (inReadingKey || !modalDialogOpen())) {
        event.preventDefault();
        onToggleHelp();
        return;
      }
      // Only a *modal* dialog takes the keyboard; non-modal panels and popovers don't (RF1).
      if (modalDialogOpen()) return;
      if (!enabled) return;

      const handled = (action: () => void) => {
        event.preventDefault();
        action();
      };
      const character = key.length === 1 ? key.toLowerCase() : null;

      if (key === " ") {
        const keyboardFocus = element !== null && element !== pointerFocused;
        const action = spaceAction(owner, keyboardFocus);
        if (action === "native") return;
        return handled(() => {
          if (action === "toggle-blur" && element instanceof HTMLElement) { element.blur(); pointerFocused = null; }
          playback.toggle();
        });
      }
      if ((owner === "arrows" || owner === "widget") && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(key)) return;

      switch (key) {
        case "ArrowLeft":
        case "ArrowRight": {
          const delta = key === "ArrowLeft" ? -1 : 1;
          if (event.shiftKey) {
            const target = lineStepMeasure(playback.playhead.measure, delta);
            if (target !== null) return handled(() => playback.seekToMeasure(target));
            return;
          }
          return handled(() => playback.stepMeasure(delta));
        }
        case "Home":
          return handled(() => playback.backToStart());
        case "End":
          return handled(() => playback.seekToMeasure(playback.lastMeasureNumber));
        case "PageDown":
        case "PageUp":
          return handled(() => { onUserScroll?.(); turnPage(key === "PageDown" ? 1 : -1); });
        case "ArrowDown":
        case "ArrowUp":
          if (event.shiftKey) return;
          return handled(() => { onUserScroll?.(); scrollLines(key === "ArrowDown" ? 1 : -1); });
      }

      if (!characterKeys || character === null) return;
      switch (character) {
        case "k":
          return handled(() => playback.toggle());
        case "l":
          // The same loop as the Loop button: section / last loop (RF8).
          return handled(() => playback.toggleLoop());
        case "s":
          if (playback.nextNoteMeasure === null) return;
          return handled(() => playback.skipRest());
        case "-":
        case "_":
          return handled(() => playback.nudgeSpeed(-1));
        case "=":
        case "+":
          return handled(() => playback.nudgeSpeed(1));
        case "0":
          return handled(() => playback.setSpeed(1));
        case "c":
          return handled(() => playback.setCountIn(!playback.countIn));
        case "f":
          // Scrolled away while playing: F brings the playing bar back (the pill's promise, RF16).
          if (follow?.detached && playback.follow) return handled(() => follow.returnToPlayhead());
          return handled(() => playback.setFollow(!playback.follow));
        case "m":
          return handled(() => playback.setMuted(!playback.muted));
        case "[":
          return handled(() => playback.stepMeasure(-1));
        case "]":
          return handled(() => playback.stepMeasure(1));
        case "g": {
          const field = document.querySelector<HTMLInputElement>("[data-shortcut='bar-field'], #measure-jump, #bar-field");
          if (!field) return;
          // preventScroll: Chrome would scroll a sticky control toward its un-stuck spot (RF10).
          return handled(() => { field.focus({ preventScroll: true }); field.select(); });
        }
        case "p":
          if (!onOpenParts) return;
          return handled(() => onOpenParts());
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("keydown", onKeyCapture, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("keydown", onKeyCapture, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
