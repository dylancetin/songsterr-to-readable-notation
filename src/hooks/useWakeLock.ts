import { useEffect } from "react";

/**
 * M6: keep the screen on while `active` (a phone on a music stand must not
 * dim mid-song). Re-acquires the lock when the tab becomes visible again —
 * browsers drop it whenever the page is hidden. Silently does nothing when the
 * API is missing or the request is refused (low-power mode).
 */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    const wakeLock = typeof navigator !== "undefined" ? navigator.wakeLock : undefined;
    if (!active || !wakeLock) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible" || (sentinel && !sentinel.released)) return;
      try {
        const lock = await wakeLock.request("screen");
        if (cancelled) void lock.release().catch(() => {});
        else sentinel = lock;
      } catch {
        // Refused (battery saver, permissions policy): reading still works.
      }
    };
    const onVisibility = () => { void acquire(); };
    void acquire();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => {});
    };
  }, [active]);
}
