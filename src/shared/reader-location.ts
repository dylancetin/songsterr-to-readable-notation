import { z } from "zod";
import { trackSummarySchema } from "./model";
import type { ImportResult, TrackSummary } from "./model";
import { clampSpeed } from "../audio/practice";

export const sourceUrlSchema = z
  .string()
  .trim()
  .min(1, "Paste a Songsterr song link, or use Try God Only Knows below.")
  .max(2048, "This link is too long. Copy the song's address from Songsterr again.")
  .url("Enter a complete song link, starting with https://www.songsterr.com/.")
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return (
          url.protocol === "https:" &&
          (url.hostname === "songsterr.com" || url.hostname === "www.songsterr.com") &&
          url.username === "" && url.password === "" &&
          (url.port === "" || url.port === "443")
        );
      } catch {
        return false;
      }
    },
    "Use a Songsterr song link. You can open the example with Try God Only Knows.",
  )
  .brand<"SongsterrUrl">();

/* ---- Tolerant song-link parsing (user input: typed, pasted, shared) ---- */

export type SongLinkProblem =
  /** Nothing entered. */
  | "empty"
  /** Text without any songsterr.com address in it (e.g. a song name). */
  | "not_a_link"
  /** A songsterr.com address that is unsafe or malformed (credentials, port, other subdomain). */
  | "not_songsterr"
  /** A Songsterr address that isn't a song page (home page, search, artist page). */
  | "not_a_song_page"
  | "too_long";

export type SongLinkResult =
  | { ok: true; url: SourceUrl; songId: number }
  | { ok: false; problem: SongLinkProblem; message: string; /** The non-link text, for a "search Songsterr" hint. */ query?: string };

const SONG_LINK_MESSAGES: Record<SongLinkProblem, string> = {
  empty: "Paste a Songsterr song link to open it.",
  not_a_link: "That doesn't look like a Songsterr link. Open the song on songsterr.com and copy the address from your browser.",
  not_songsterr: "Only links to songsterr.com songs can be opened. Copy the song's address from Songsterr again.",
  not_a_song_page: "That Songsterr link isn't a song page. Open a song and copy its address.",
  too_long: "This link is too long. Copy the song's address from Songsterr again.",
};

/** Matches a songsterr.com address anywhere in text, with or without a scheme. */
const SONGSTERR_IN_TEXT = /(?:https?:\/\/)?[^\s/"'<>()[\]]*songsterr\.com(?::\d*)?(?:[/?#][^\s"'<>]*)?/i;
/** Same song-ID rule the server applies: `-s31795` or `/s31795`, optionally followed by `t<part>`. */
const SONG_ID_IN_PATH = /(?:^|[-/])s([1-9]\d*)(?:t\d+)?(?=$|[-/])/;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>"'»”’…]+$/u;

function songLinkFailure(problem: SongLinkProblem, query?: string): SongLinkResult {
  return { ok: false, problem, message: SONG_LINK_MESSAGES[problem], ...(query ? { query } : {}) };
}

/**
 * Turn whatever the user pasted into a canonical Songsterr song URL.
 * Accepts links without a scheme, `http:`, share-sheet text around the link,
 * trailing punctuation and tracking fragments. Keeps the same safety rules as
 * the server (HTTPS, songsterr.com / www.songsterr.com, no credentials/port).
 */
export function parseSongLink(input: string | null | undefined): SongLinkResult {
  const text = (input ?? "").trim();
  if (!text) return songLinkFailure("empty");
  if (text.length > 2048) return songLinkFailure("too_long");

  const match = text.match(SONGSTERR_IN_TEXT);
  if (!match) return songLinkFailure("not_a_link", text.length <= 120 ? text : undefined);

  let candidate = match[0].replace(TRAILING_PUNCTUATION, "");
  if (/^http:\/\//i.test(candidate)) candidate = `https://${candidate.slice(7)}`;
  else if (!/^https:\/\//i.test(candidate)) candidate = `https://${candidate.replace(/^\/+/, "")}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return songLinkFailure("not_songsterr");
  }
  url.hostname = url.hostname.toLowerCase();
  if (
    (url.hostname !== "songsterr.com" && url.hostname !== "www.songsterr.com") ||
    url.username !== "" || url.password !== "" ||
    (url.port !== "" && url.port !== "443")
  ) {
    return songLinkFailure("not_songsterr");
  }
  url.port = "";
  // Keep the part fragment the server understands (#t5); drop anything else.
  if (!/^#t\d+$/.test(url.hash)) url.hash = "";

  const songId = url.pathname.match(SONG_ID_IN_PATH)?.[1];
  if (!songId) return songLinkFailure("not_a_song_page");

  const parsed = sourceUrlSchema.safeParse(url.href);
  if (!parsed.success) return songLinkFailure("not_songsterr");
  return { ok: true, url: parsed.data, songId: Number(songId) };
}

/** Songsterr's own search page for text that isn't a link (opens in a new tab). */
export function songsterrSearchUrl(query: string): string {
  const url = new URL("https://www.songsterr.com/");
  url.searchParams.set("pattern", query.trim());
  return url.href;
}

/** The numeric Songsterr song ID in a source URL, or null. */
export function songIdFromUrl(sourceUrl: string): number | null {
  try {
    const id = new URL(sourceUrl).pathname.match(SONG_ID_IN_PATH)?.[1];
    return id ? Number(id) : null;
  } catch {
    return null;
  }
}

/**
 * A song link shared to the app (Android share target / bookmarklets):
 * `?url=` or `?text=` (or `?title=`) containing a Songsterr song link.
 */
export function readSharedSongLink(url: URL): SourceUrl | null {
  for (const key of ["url", "text", "title"]) {
    const result = parseSongLink(url.searchParams.get(key));
    if (result.ok) return result.url;
  }
  return null;
}

const integerParameter = z.string().regex(/^-?\d+$/).transform(Number).pipe(z.number().int());
const trackParameter = integerParameter.pipe(trackSummarySchema.shape.id.max(4095)).nullable().catch(null);
const readerSettingsSchema = z.object({
  transpose: integerParameter.pipe(z.number().min(-12).max(12)).catch(0),
  accidentalStyle: z.enum(["sharps", "flats"]).catch("sharps"),
  zoom: integerParameter.pipe(z.union([z.literal(75), z.literal(100), z.literal(125), z.literal(150)])).catch(100),
  bar: integerParameter.pipe(z.number().positive()).nullable().catch(null),
  showLyrics: z.enum(["0", "1"]).transform((value) => value === "1").catch(true),
});

export type SourceUrl = z.infer<typeof sourceUrlSchema>;
export type ReaderSettings = z.infer<typeof readerSettingsSchema>;
export type ScoreReaderLocation = {
  kind: "score";
  url: SourceUrl;
  trackId: TrackSummary["id"] | null;
  settings: ReaderSettings;
};
export type ReaderLocation = { kind: "empty" } | ScoreReaderLocation;

export const DEFAULT_READER_SETTINGS: ReaderSettings = readerSettingsSchema.parse({});

export function readReaderLocation(url: URL): ReaderLocation {
  const params = url.searchParams;
  const source = sourceUrlSchema.safeParse(params.get("song"));
  if (!source.success) return { kind: "empty" };
  return {
    kind: "score",
    url: source.data,
    trackId: trackParameter.parse(params.get("track")),
    settings: withPreferredDefaults(readerSettingsSchema.parse({
      transpose: params.get("transpose"),
      accidentalStyle: params.get("accidentals"),
      zoom: params.get("zoom"),
      bar: params.get("bar"),
      showLyrics: params.get("lyrics"),
    }), params),
  };
}

export function createReaderUrl({ currentUrl, sourceUrl, trackId, settings }: {
  currentUrl: URL;
  sourceUrl: ImportResult["song"]["sourceUrl"];
  trackId: TrackSummary["id"];
  settings: ReaderSettings;
}): URL {
  const url = new URL(currentUrl);
  const params = url.searchParams;
  for (const key of ["song", "track", "transpose", "accidentals", "zoom", "bar", "lyrics"]) {
    params.delete(key);
  }
  params.set("song", sourceUrl);
  params.set("track", String(trackId));
  if (settings.transpose !== 0) params.set("transpose", String(settings.transpose));
  if (settings.accidentalStyle !== "sharps") params.set("accidentals", settings.accidentalStyle);
  // Zoom is a device setting, not part of the music (RF12): read from old links, never written.
  if (settings.bar !== null) params.set("bar", String(settings.bar));
  if (!settings.showLyrics) params.set("lyrics", "0");
  return url;
}

/* ---- Personal defaults and practice state (owned by B2: playback & app state) ---- */

/** View settings that fall back to the user's stored preference when absent from the URL. */
export type PreferredReaderDefaults = Partial<Pick<ReaderSettings, "accidentalStyle" | "zoom" | "showLyrics">>;
let preferredDefaults: PreferredReaderDefaults = {};

/**
 * Set by the preferences hook: URL parameters still win, but a link without
 * `zoom`/`accidentals`/`lyrics` opens with the reader's own choices.
 */
export function setPreferredReaderDefaults(defaults: PreferredReaderDefaults) {
  preferredDefaults = { ...defaults };
}

/** Reader settings for "no song open" / reset: hard defaults plus personal view preferences. */
export function preferredReaderSettings(): ReaderSettings {
  return { ...DEFAULT_READER_SETTINGS, ...preferredDefaults };
}

function withPreferredDefaults(settings: ReaderSettings, params: URLSearchParams): ReaderSettings {
  const result = { ...settings };
  if (!params.has("accidentals") && preferredDefaults.accidentalStyle) result.accidentalStyle = preferredDefaults.accidentalStyle;
  if (!params.has("zoom") && preferredDefaults.zoom) result.zoom = preferredDefaults.zoom;
  if (!params.has("lyrics") && preferredDefaults.showLyrics !== undefined) result.showLyrics = preferredDefaults.showLyrics;
  return result;
}

/**
 * Practice state shared through links: `speed=75` (percent) and `loop=9-16` (bars).
 * Only the explicit share link carries it (RF12); the address bar does not.
 */
export type PracticeLocation = { speed: number | null; loop: { start: number; end: number } | null };

const speedParameter = z.string().regex(/^\d{1,3}$/).transform((value) => clampSpeed(Number(value) / 100));
const loopParameter = z.string().regex(/^\d{1,5}-\d{1,5}$/).transform((value) => {
  const [a = 0, b = 0] = value.split("-").map(Number);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}).pipe(z.object({ start: z.number().int().positive(), end: z.number().int().positive() }));

export function readPracticeLocation(url: URL): PracticeLocation {
  const speed = speedParameter.safeParse(url.searchParams.get("speed"));
  const loop = loopParameter.safeParse(url.searchParams.get("loop"));
  return { speed: speed.success ? speed.data : null, loop: loop.success ? loop.data : null };
}

/** Remove practice parameters (once a shared link's practice state has been applied). */
export function withoutPracticeParams(currentUrl: URL): URL {
  return withPracticeParams(currentUrl, { speed: null, loop: null });
}

/** Write practice state into a reader URL; default speed (100 %) and no loop remove the parameters. */
export function withPracticeParams(currentUrl: URL, { speed, loop }: PracticeLocation): URL {
  const url = new URL(currentUrl);
  const percent = speed === null ? 100 : Math.round(speed * 100);
  if (percent === 100) url.searchParams.delete("speed");
  else url.searchParams.set("speed", String(percent));
  if (loop) url.searchParams.set("loop", `${loop.start}-${loop.end}`);
  else url.searchParams.delete("loop");
  return url;
}
