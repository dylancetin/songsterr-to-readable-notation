import { describe, expect, test } from "bun:test";
import { EXAMPLE_URL } from "./model";
import {
  createReaderUrl, DEFAULT_READER_SETTINGS, parseSongLink, readReaderLocation, readSharedSongLink, songIdFromUrl,
  songsterrSearchUrl, sourceUrlSchema,
} from "./reader-location";

const exampleUrl = sourceUrlSchema.parse(EXAMPLE_URL);

function locationUrl(params: Record<string, string> = {}) {
  const url = new URL("https://notes.example/");
  url.searchParams.set("song", EXAMPLE_URL);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

describe("reader URL state", () => {
  test("round-trips the source link, track zero, and every reading setting", () => {
    const sourceUrl = sourceUrlSchema.parse(`${EXAMPLE_URL}?t=5&revision=123#t5`);
    const settings = { transpose: -7, accidentalStyle: "flats", zoom: 125, bar: 4, showLyrics: false } satisfies
      Parameters<typeof createReaderUrl>[0]["settings"];
    const currentUrl = new URL("https://notes.example/?theme=paper#score-page");
    const url = createReaderUrl({ currentUrl, sourceUrl, trackId: 0, settings });

    // Zoom is a device setting: never written (RF12); the reader's own default applies.
    expect(url.searchParams.has("zoom")).toBe(false);
    expect(readReaderLocation(url)).toEqual({ kind: "score", url: sourceUrl, trackId: 0, settings: { ...settings, zoom: 100 } });
    expect(url.searchParams.get("theme")).toBe("paper");
    expect(url.hash).toBe("#score-page");
    expect(currentUrl.href).toBe("https://notes.example/?theme=paper#score-page");
  });

  test("a source link alone restores defaults and leaves track selection to the importer", () => {
    expect(readReaderLocation(locationUrl())).toEqual({
      kind: "score", url: exampleUrl, trackId: null, settings: DEFAULT_READER_SETTINGS,
    });
  });

  test("returning settings to defaults removes stale and duplicated parameters", () => {
    const currentUrl = locationUrl({ track: "5", transpose: "12", accidentals: "flats", zoom: "150", bar: "8", lyrics: "0" });
    currentUrl.searchParams.append("track", "9");
    const url = createReaderUrl({ currentUrl, sourceUrl: EXAMPLE_URL, trackId: 0, settings: DEFAULT_READER_SETTINGS });

    expect([...url.searchParams.keys()]).toEqual(["song", "track"]);
    expect(url.searchParams.getAll("track")).toEqual(["0"]);
    expect(readReaderLocation(url)).toEqual({
      kind: "score", url: exampleUrl, trackId: 0, settings: DEFAULT_READER_SETTINGS,
    });
  });

  test("invalid settings fall back independently without discarding valid ones", () => {
    expect(readReaderLocation(locationUrl({
      track: "-1", transpose: "13", accidentals: "flats", zoom: "110", bar: "0", lyrics: "false",
    }))).toEqual({
      kind: "score", url: exampleUrl, trackId: null,
      settings: { ...DEFAULT_READER_SETTINGS, accidentalStyle: "flats" },
    });
  });

  test("numeric parameters reject coercion tricks and unsafe integers", () => {
    for (const value of ["", " ", "0x4", "1e2", "1.5", "Infinity", "9007199254740992"]) {
      expect(readReaderLocation(locationUrl({ track: value, transpose: value, zoom: value, bar: value }))).toEqual({
        kind: "score", url: exampleUrl, trackId: null, settings: DEFAULT_READER_SETTINGS,
      });
    }
    expect(readReaderLocation(locationUrl({ track: "4096" }))).toMatchObject({ trackId: null });
  });

  test("accepts the limits supported by the reader", () => {
    expect(readReaderLocation(locationUrl({ track: "4095", transpose: "-12", zoom: "75", bar: "1", lyrics: "1" })))
      .toMatchObject({ trackId: 4095, settings: { transpose: -12, zoom: 75, bar: 1, showLyrics: true } });
    expect(readReaderLocation(locationUrl({ transpose: "12", zoom: "150" })))
      .toMatchObject({ settings: { transpose: 12, zoom: 150 } });
  });

  test("missing and unsafe source links do not trigger an import", () => {
    expect(readReaderLocation(new URL("https://notes.example/?track=0"))).toEqual({ kind: "empty" });
    for (const song of [
      "https://example.com/song", "http://www.songsterr.com/song", "https://songsterr.com.evil.example/song",
      "https://user:password@www.songsterr.com/song", "https://www.songsterr.com:8080/song", "not a URL",
    ]) {
      expect(readReaderLocation(locationUrl({ song }))).toEqual({ kind: "empty" });
    }
  });
});

describe("tolerant song-link parsing", () => {
  const canonical = "https://www.songsterr.com/a/wsa/beatles-in-my-life-tab-s2814";

  test("accepts links without a scheme, with http, and inside share-sheet text", () => {
    for (const input of [
      canonical,
      "songsterr.com/a/wsa/beatles-in-my-life-tab-s2814",
      "www.songsterr.com/a/wsa/beatles-in-my-life-tab-s2814",
      "http://www.songsterr.com/a/wsa/beatles-in-my-life-tab-s2814",
      "  HTTPS://WWW.SONGSTERR.COM/a/wsa/beatles-in-my-life-tab-s2814  ",
      "Check this https://www.songsterr.com/a/wsa/beatles-in-my-life-tab-s2814 out!",
      "In My Life tab (https://www.songsterr.com/a/wsa/beatles-in-my-life-tab-s2814).",
      "https://www.songsterr.com/a/wsa/beatles-in-my-life-tab-s2814#comments",
      "https://www.songsterr.com:443/a/wsa/beatles-in-my-life-tab-s2814",
    ]) {
      const result = parseSongLink(input);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(new URL(result.url).hostname).toMatch(/^(www\.)?songsterr\.com$/);
        expect(result.url.startsWith("https://")).toBe(true);
        expect(result.url.endsWith("beatles-in-my-life-tab-s2814")).toBe(true);
        expect(result.songId).toBe(2814);
      }
    }
  });

  test("keeps part references the server understands", () => {
    const fromFragment = parseSongLink(`${EXAMPLE_URL}#t5`);
    expect<string | false>(fromFragment.ok && fromFragment.url).toBe(`${EXAMPLE_URL}#t5`);
    const fromPath = parseSongLink("songsterr.com/a/wsa/beach-boys-god-only-knows-vocal-tab-s31795t5");
    expect(fromPath.ok && fromPath.songId).toBe(31795);
    const fromQuery = parseSongLink(`${EXAMPLE_URL}?t=5`);
    expect<string | false>(fromQuery.ok && fromQuery.url).toBe(`${EXAMPLE_URL}?t=5`);
  });

  test("explains what is wrong with input that cannot be opened", () => {
    expect(parseSongLink("")).toMatchObject({ ok: false, problem: "empty" });
    expect(parseSongLink("   ")).toMatchObject({ ok: false, problem: "empty" });
    expect(parseSongLink("in my life beatles")).toMatchObject({ ok: false, problem: "not_a_link", query: "in my life beatles" });
    expect(parseSongLink("https://example.com/a/wsa/song-s31795")).toMatchObject({ ok: false, problem: "not_a_link" });
    expect(parseSongLink("https://www.songsterr.com/")).toMatchObject({ ok: false, problem: "not_a_song_page" });
    expect(parseSongLink("songsterr.com/a/wb/beatles-tabs-a12")).toMatchObject({ ok: false, problem: "not_a_song_page" });
    expect(parseSongLink("x".repeat(2049))).toMatchObject({ ok: false, problem: "too_long" });
  });

  test("keeps the server's safety rules", () => {
    for (const input of [
      "https://songsterr.com.evil.example/a/wsa/song-s31795",
      "https://evil.songsterr.com/a/wsa/song-s31795",
      "https://user:password@www.songsterr.com/a/wsa/song-s31795",
      "https://www.songsterr.com:8080/a/wsa/song-s31795",
      "https://notsongsterr.com/a/wsa/song-s31795",
    ]) {
      expect(parseSongLink(input).ok).toBe(false);
    }
  });

  test("reads links shared to the app and builds Songsterr search links", () => {
    expect<string | null>(readSharedSongLink(new URL(`https://notes.example/?text=${encodeURIComponent(`Listen: ${canonical}`)}`))).toBe(canonical);
    expect<string | null>(readSharedSongLink(new URL(`https://notes.example/?url=${encodeURIComponent(canonical)}`))).toBe(canonical);
    expect(readSharedSongLink(new URL("https://notes.example/?text=hello"))).toBeNull();
    expect(songsterrSearchUrl(" in my life ")).toBe("https://www.songsterr.com/?pattern=in+my+life");
    expect(songIdFromUrl(EXAMPLE_URL)).toBe(31795);
    expect(songIdFromUrl("not a url")).toBeNull();
  });
});

describe("personal defaults and practice parameters", () => {
  test("absent view parameters fall back to the reader's preferences; present ones win", async () => {
    const { setPreferredReaderDefaults, preferredReaderSettings } = await import("./reader-location");
    setPreferredReaderDefaults({ zoom: 150, accidentalStyle: "flats", showLyrics: false });
    try {
      const location = readReaderLocation(locationUrl({ zoom: "75" }));
      expect(location.kind === "score" && location.settings).toEqual({
        ...DEFAULT_READER_SETTINGS, zoom: 75, accidentalStyle: "flats", showLyrics: false,
      });
      expect(preferredReaderSettings()).toEqual({ ...DEFAULT_READER_SETTINGS, zoom: 150, accidentalStyle: "flats", showLyrics: false });
    } finally {
      setPreferredReaderDefaults({});
    }
  });

  test("speed and loop round-trip and reject junk", async () => {
    const { readPracticeLocation, withPracticeParams } = await import("./reader-location");
    const url = withPracticeParams(locationUrl({ bar: "4" }), { speed: 0.75, loop: { start: 9, end: 16 } });
    expect(url.searchParams.get("speed")).toBe("75");
    expect(url.searchParams.get("loop")).toBe("9-16");
    expect(url.searchParams.get("bar")).toBe("4");
    expect(readPracticeLocation(url)).toEqual({ speed: 0.75, loop: { start: 9, end: 16 } });
    expect(readPracticeLocation(locationUrl({ loop: "16-9" })).loop).toEqual({ start: 9, end: 16 });
    const cleared = withPracticeParams(url, { speed: 1, loop: null });
    expect(cleared.searchParams.has("speed")).toBe(false);
    expect(cleared.searchParams.has("loop")).toBe(false);
    for (const value of ["", "abc", "1000", "0-3", "1e2", "3-"]) {
      expect(readPracticeLocation(locationUrl({ speed: value, loop: value }))).toEqual({ speed: null, loop: null });
    }
  });

  test("link speeds clamp to the one speed range (40–125 %)", async () => {
    const { readPracticeLocation, withoutPracticeParams } = await import("./reader-location");
    expect(readPracticeLocation(locationUrl({ speed: "25" })).speed).toBe(0.4);
    expect(readPracticeLocation(locationUrl({ speed: "150" })).speed).toBe(1.25);
    expect(readPracticeLocation(locationUrl({ speed: "87" })).speed).toBe(0.85);
    const stripped = withoutPracticeParams(locationUrl({ speed: "75", loop: "9-16", bar: "4" }));
    expect([...stripped.searchParams.keys()]).toEqual(["song", "bar"]);
  });
});
