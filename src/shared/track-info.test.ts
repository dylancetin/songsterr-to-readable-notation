import { describe, expect, test } from "bun:test";
import { splitTrackName } from "./track-info";

describe("splitTrackName", () => {
  test("keeps a plain name as the part", () => {
    expect(splitTrackName("Flute")).toEqual({ part: "Flute", performer: null });
  });

  test("splits performer and part", () => {
    expect(splitTrackName("Carl Wilson | Lead Vocals")).toEqual({ part: "Lead Vocals", performer: "Carl Wilson" });
  });

  test("uses the last segment as the part and folds gear into the byline", () => {
    expect(splitTrackName("George Harrison | Fender Stratocaster | Lead Guitar")).toEqual({
      part: "Lead Guitar",
      performer: "George Harrison · Fender Stratocaster",
    });
  });

  test("ignores empty segments", () => {
    expect(splitTrackName("Hal Blaine | ")).toEqual({ part: "Hal Blaine", performer: null });
  });
});
