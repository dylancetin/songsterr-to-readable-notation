import { useCallback, useEffect, useRef, useState } from "react";

export type ShareState = "idle" | "copied" | "failed";

type ShareLinkOptions = {
  /**
   * The link to share, built at the moment of sharing (App's `getShareUrl`,
   * from the live playhead with speed and loop). Falls back to the page URL.
   */
  getShareUrl?: () => string;
  /** Title for the native share sheet ("God Only Knows – Lead Vocals"); null = nothing to share. */
  title: string | null;
};

/** Native share sheets are for touch devices; desktop browsers that expose `navigator.share` still get "Copy link". */
function prefersNativeShare() {
  return typeof navigator !== "undefined" && typeof navigator.share === "function"
    && typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
}

/**
 * "Share" / "Copy link" for the open view (RF15). Used by the header button and
 * by the compact Settings sheet's "More" section, so both behave the same:
 *  - touch devices with a share sheet open it (cancelling is silent),
 *  - everything else copies the link and reports "Link copied" for 2 s,
 *  - a failed copy reports "Couldn't copy".
 * `announcement` is polite live-region text for screen readers.
 */
export function useShareLink({ getShareUrl, title }: ShareLinkOptions) {
  const [state, setState] = useState<ShareState>("idle");
  const [nativeShare, setNativeShare] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef({ getShareUrl, title });
  latest.current = { getShareUrl, title };

  useEffect(() => {
    const coarse = window.matchMedia("(pointer: coarse)");
    const update = () => setNativeShare(prefersNativeShare());
    update();
    coarse.addEventListener("change", update);
    return () => {
      coarse.removeEventListener("change", update);
      window.clearTimeout(timer.current);
    };
  }, []);

  const share = useCallback(async () => {
    const { getShareUrl: build, title: shareTitle } = latest.current;
    const url = build ? build() : window.location.href;
    window.clearTimeout(timer.current);
    setState("idle");
    if (prefersNativeShare() && shareTitle) {
      try {
        await navigator.share({ title: shareTitle, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Share sheet unavailable after all (e.g. not allowed): fall back to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
    } catch {
      setState("failed");
    }
    timer.current = window.setTimeout(() => setState("idle"), 2000);
  }, []);

  return {
    state,
    share,
    /** The share sheet will open (label "Share", share icon) instead of copying. */
    nativeShare,
    /** Visible button label for the current state. */
    label: shareLabel(state, nativeShare),
    /** Polite live-region text ("" when there is nothing to say). */
    announcement: state === "copied" ? "Link to this view copied" : state === "failed" ? "Couldn't copy the link" : "",
  };
}

export function shareLabel(state: ShareState, nativeShare: boolean) {
  if (state === "copied") return "Link copied";
  if (state === "failed") return "Couldn't copy";
  return nativeShare ? "Share" : "Copy link";
}

export type ShareLink = ReturnType<typeof useShareLink>;
