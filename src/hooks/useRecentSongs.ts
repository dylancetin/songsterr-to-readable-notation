import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { songIdFromUrl } from "../shared/reader-location";

const STORAGE_KEY = "note-line:recent:v1";
const MAX_RECENTS = 12;

const recentSongSchema = z.object({
  sourceUrl: z.string().url(),
  songId: z.number().int().positive(),
  title: z.string(),
  artist: z.string(),
  trackId: z.number().int().nonnegative(),
  trackName: z.string(),
  bar: z.number().int().positive().nullable(),
  openedAt: z.number(),
});
const recentListSchema = z.array(z.unknown()).transform((items) =>
  items.flatMap((item) => {
    const parsed = recentSongSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  }),
);

export type RecentSong = z.infer<typeof recentSongSchema>;
export type RecentSongInput = Omit<RecentSong, "songId" | "openedAt"> & { openedAt?: number };

function readStorage(): RecentSong[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = recentListSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.slice(0, MAX_RECENTS) : [];
  } catch {
    return [];
  }
}

function writeStorage(list: RecentSong[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    // Storage full or disabled (private mode): recents simply aren't kept.
  }
}

/**
 * The last songs the user opened (localStorage `note-line:recent:v1`), newest
 * first, one entry per Songsterr song. Synced across tabs via the storage event.
 */
export function useRecentSongs() {
  const [recents, setRecents] = useState<RecentSong[]>(() => (typeof window === "undefined" ? [] : readStorage()));

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === STORAGE_KEY) setRecents(readStorage());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const update = useCallback((change: (list: RecentSong[]) => RecentSong[]) => {
    setRecents((current) => {
      const next = change(current).slice(0, MAX_RECENTS);
      writeStorage(next);
      return next;
    });
  }, []);

  /** Record (or refresh) a song; moves it to the top unless `keepOrder`. */
  const remember = useCallback((input: RecentSongInput, options: { keepOrder?: boolean } = {}) => {
    const songId = songIdFromUrl(input.sourceUrl);
    if (songId === null) return;
    update((list) => {
      const existing = list.find((item) => item.songId === songId);
      const entry: RecentSong = {
        ...input,
        songId,
        openedAt: options.keepOrder && existing ? existing.openedAt : input.openedAt ?? Date.now(),
      };
      if (
        existing && options.keepOrder &&
        existing.trackId === entry.trackId && existing.bar === entry.bar && existing.trackName === entry.trackName
      ) {
        return list;
      }
      if (options.keepOrder && existing) return list.map((item) => (item.songId === songId ? entry : item));
      return [entry, ...list.filter((item) => item.songId !== songId)];
    });
  }, [update]);

  const remove = useCallback((songId: number) => {
    update((list) => list.filter((item) => item.songId !== songId));
  }, [update]);

  const clear = useCallback(() => update(() => []), [update]);

  return { recents, remember, remove, clear };
}

/** "just now", "5 min ago", "yesterday", "3 days ago", "12 Mar". */
export function relativeTime(timestamp: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - timestamp) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
