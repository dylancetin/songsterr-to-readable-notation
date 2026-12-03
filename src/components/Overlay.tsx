import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode, RefObject } from "react";
import { X } from "lucide-react";

/**
 * One overlay primitive for every floating surface in the reader chrome, built
 * on <dialog> so modal variants get a focus trap, inert background and Escape
 * for free.
 *
 *   sheet        bottom sheet (compact tier). Modal, drag the grabber down to dismiss.
 *   slide-left   left slide-over (medium tier parts list). Modal.
 *   slide-right  right slide-over (reading key on medium / narrow expanded). Modal.
 *   dock-right   non-modal column docked to the right edge, from the top of
 *                `.workspace` (or the viewport top once scrolled) to the bottom.
 *                The page makes room for it (see `html.has-key-dock` in App.css),
 *                so nothing underneath is covered (reading key on wide screens).
 *   popover      non-modal panel anchored to a button (settings, speed on medium/expanded).
 *
 * Behaviour shared by all variants: Escape closes, focus moves into the surface
 * on open (initialFocus → heading) and returns to the opener on close, the page
 * never scrolls on open/close. Modal variants lock page scroll and close on a
 * scrim tap; popovers close on an outside press.
 */
export type OverlayVariant = "sheet" | "slide-left" | "slide-right" | "dock-right" | "popover";

type OverlayProps = {
  open: boolean;
  onClose: () => void;
  variant: OverlayVariant;
  /** Visible heading text. */
  title: ReactNode;
  /** Optional element rendered at the end of the header row (before Close). */
  headerExtra?: ReactNode;
  /** popover only: the button it hangs from (also excluded from outside-press). */
  anchorRef?: RefObject<HTMLElement | null>;
  /** popover only: open above the anchor (e.g. from a bottom bar). Auto-flips when there's no room. */
  placement?: "below" | "above";
  /** Element to focus on open; defaults to the heading. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  className?: string;
  id?: string;
  /** Hide the visible header (title still labels the dialog). */
  bare?: boolean;
  children: ReactNode;
};

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let scrollLocks = 0;

export function Overlay({
  open,
  onClose,
  variant,
  title,
  headerExtra,
  anchorRef,
  placement = "below",
  initialFocusRef,
  className,
  id,
  bare = false,
  children,
}: OverlayProps) {
  const dialog = useRef<HTMLDialogElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const modal = variant === "sheet" || variant === "slide-left" || variant === "slide-right";
  const lockHeld = useRef(false);
  const acquireLock = () => {
    if (lockHeld.current) return;
    lockHeld.current = true;
    if (scrollLocks++ === 0) document.documentElement.classList.add("is-scroll-locked");
  };
  const releaseLock = useCallback(() => {
    if (!lockHeld.current) return;
    lockHeld.current = false;
    scrollLocks = Math.max(0, scrollLocks - 1);
    if (scrollLocks === 0) document.documentElement.classList.remove("is-scroll-locked");
  }, []);

  const position = useCallback(() => {
    const element = dialog.current;
    const anchor = anchorRef?.current;
    if (!element || variant !== "popover" || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    const margin = 8;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const viewportW = document.documentElement.clientWidth;
    const viewportH = window.innerHeight;
    let left = Math.min(rect.right - width, viewportW - width - margin);
    left = Math.max(margin, left);
    const roomBelow = viewportH - rect.bottom - margin;
    const roomAbove = rect.top - margin;
    const above = placement === "above" ? roomAbove >= Math.min(height, 240) || roomAbove > roomBelow : roomBelow < Math.min(height, 240) && roomAbove > roomBelow;
    const maxHeight = Math.max(160, (above ? roomAbove : roomBelow) - margin);
    element.style.left = `${left}px`;
    element.style.maxHeight = `${maxHeight}px`;
    element.style.top = above ? `${Math.max(margin, rect.top - margin - Math.min(height, maxHeight))}px` : `${rect.bottom + margin}px`;
    element.dataset.side = above ? "above" : "below";
  }, [anchorRef, placement, variant]);

  // Open / close the native dialog.
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      element.style.removeProperty("--drag");
      // show()/showModal() run the dialog focusing steps, which may scroll the
      // page to the dialog's not-yet-positioned box; the page must never move.
      const { scrollX, scrollY } = window;
      if (modal) {
        element.showModal();
        acquireLock();
      } else {
        element.show();
      }
      position();
      const target = initialFocusRef?.current ?? heading.current ?? element;
      target.focus({ preventScroll: true });
      if (window.scrollX !== scrollX || window.scrollY !== scrollY) window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });
    } else if (!open && element.open) {
      // Hand focus back ourselves, without scrolling, BEFORE close(): the native
      // dialog close restores focus with the scrolling focus steps, and for an
      // opener inside the sticky transport row that jumped the page up by
      // hundreds of pixels on every Settings close.
      const target = returnFocus.current;
      if (target && target.isConnected && element.contains(document.activeElement)) target.focus({ preventScroll: true });
      element.close();
    }
  }, [open, modal, position, initialFocusRef]);

  // Release scroll lock / restore focus whenever the dialog closes (any path).
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const handleClose = () => {
      releaseLock();
      const target = returnFocus.current;
      returnFocus.current = null;
      const active = document.activeElement;
      if (target && target.isConnected && (!active || active === document.body || element.contains(active))) {
        target.focus({ preventScroll: true });
      }
    };
    element.addEventListener("close", handleClose);
    return () => element.removeEventListener("close", handleClose);
  }, [releaseLock]);

  // Unmounting while open (e.g. a tier change remounts the overlay): release the lock.
  useEffect(() => () => {
    releaseLock();
    const element = dialog.current;
    if (!element?.open) return;
    const target = returnFocus.current;
    if (target && target.isConnected && element.contains(document.activeElement)) target.focus({ preventScroll: true });
    element.close();
  }, [releaseLock]);

  // Docked column: start where the workspace starts (below the header) and
  // reach the viewport top once the header has scrolled away.
  useLayoutEffect(() => {
    if (!open || variant !== "dock-right") return;
    const element = dialog.current;
    let frame = 0;
    const place = () => {
      frame = 0;
      const host = document.querySelector(".workspace");
      const top = host ? Math.max(0, Math.round(host.getBoundingClientRect().top)) : 0;
      if (element) element.style.top = `${top}px`;
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [open, variant]);

  // Escape for non-modal variants, outside press for popovers, reposition on resize.
  useEffect(() => {
    if (!open || modal) return;
    const element = dialog.current;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A modal sheet stacked above handles its own Escape.
      if (document.querySelector("dialog.overlay[open]:modal")) return;
      event.preventDefault();
      onCloseRef.current();
    };
    const handlePointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!element || !target) return;
      if (element.contains(target) || anchorRef?.current?.contains(target)) return;
      if (variant === "popover") onCloseRef.current();
    };
    document.addEventListener("keydown", handleKey);
    document.addEventListener("pointerdown", handlePointer, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.removeEventListener("pointerdown", handlePointer, true);
      window.removeEventListener("resize", position);
    };
  }, [open, modal, variant, anchorRef, position]);

  // Sheet: drag the grabber/header down to dismiss (tracks the finger 1:1).
  const drag = useRef<{ id: number; startY: number; lastY: number; lastT: number; velocity: number } | null>(null);
  function onDragStart(event: ReactPointerEvent<HTMLElement>) {
    if (variant !== "sheet" || event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button, a, input")) return;
    drag.current = { id: event.pointerId, startY: event.clientY, lastY: event.clientY, lastT: event.timeStamp, velocity: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
    dialog.current?.classList.add("is-dragging");
  }
  function onDragMove(event: ReactPointerEvent<HTMLElement>) {
    const state = drag.current;
    if (!state || state.id !== event.pointerId || !dialog.current) return;
    const delta = event.clientY - state.startY;
    const dt = Math.max(1, event.timeStamp - state.lastT);
    state.velocity = (event.clientY - state.lastY) / dt;
    state.lastY = event.clientY;
    state.lastT = event.timeStamp;
    // Rubber-band upward, 1:1 downward.
    const offset = delta < 0 ? -Math.sqrt(-delta) * 2 : delta;
    dialog.current.style.setProperty("--drag", `${offset}px`);
  }
  function onDragEnd(event: ReactPointerEvent<HTMLElement>) {
    const state = drag.current;
    if (!state || state.id !== event.pointerId || !dialog.current) return;
    drag.current = null;
    const element = dialog.current;
    element.classList.remove("is-dragging");
    const delta = event.clientY - state.startY;
    if (delta > element.offsetHeight * 0.3 || (delta > 24 && state.velocity > 0.5)) {
      onCloseRef.current();
    } else {
      element.style.removeProperty("--drag");
    }
  }

  const headingId = id ? `${id}-title` : undefined;

  return (
    <dialog
      ref={dialog}
      id={id}
      className={`overlay overlay-${variant}${className ? ` ${className}` : ""}`}
      aria-labelledby={headingId}
      aria-modal={modal || undefined}
      onCancel={(event) => {
        event.preventDefault();
        onCloseRef.current();
      }}
      onClick={(event) => {
        // A click on the dialog box itself (not its content) is a scrim tap.
        if (modal && event.target === event.currentTarget) onCloseRef.current();
      }}
      data-reduced-motion={typeof window !== "undefined" && reducedMotion() ? "" : undefined}
    >
      <div className="overlay-surface">
        <div
          className={`overlay-header${bare ? " sr-only" : ""}`}
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        >
          {variant === "sheet" && <span className="overlay-grabber" aria-hidden="true" />}
          <h2 id={headingId} ref={heading} tabIndex={-1}>{title}</h2>
          {headerExtra}
          <button className="icon-button overlay-close" type="button" aria-label="Close" onClick={() => onCloseRef.current()}>
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <div className="overlay-body">{children}</div>
      </div>
    </dialog>
  );
}
