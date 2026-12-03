import { describe, expect, test } from "bun:test";
import { SETTINGS_ROW_MIN_WIDTH, transportRoom } from "./ReaderToolbar";
import { readingKeyVariant } from "./ReadingKeySheet";

describe("transportRoom", () => {
  test("keeps every inline extra only where the row fits", () => {
    expect(transportRoom(1131)).toBe("full");   // 1440 with the parts sidebar
    expect(transportRoom(971)).toBe("full");    // 1280 with the parts sidebar
    expect(transportRoom(852)).toBe("roomy");   // 900px tablet: volume to the popover
    expect(transportRoom(791)).toBe("snug");    // 1100 with the sidebar: speed too
    expect(transportRoom(720)).toBe("snug");    // 768 portrait tablet
    expect(transportRoom(640)).toBe("tight");   // icon-sized Settings / Loop
  });

  test("the settings row needs more room than the full transport", () => {
    expect(SETTINGS_ROW_MIN_WIDTH).toBeGreaterThan(960);
    expect(1131).toBeGreaterThanOrEqual(SETTINGS_ROW_MIN_WIDTH); // 1440 with the sidebar keeps the row
    expect(971).toBeLessThan(SETTINGS_ROW_MIN_WIDTH);            // 1280 with the sidebar doesn't
  });
});

describe("readingKeyVariant", () => {
  test("phones always get the bottom sheet", () => {
    expect(readingKeyVariant("compact", false, true)).toBe("sheet");
    expect(readingKeyVariant("compact", true, true)).toBe("sheet");
  });
  test("wide screens dock it beside an open score", () => {
    expect(readingKeyVariant("expanded", true, true)).toBe("dock-right");
  });
  test("narrower screens, or no score to reflow, get the modal slide-over", () => {
    expect(readingKeyVariant("medium", false, true)).toBe("slide-right");
    expect(readingKeyVariant("expanded", false, true)).toBe("slide-right");
    expect(readingKeyVariant("expanded", true, false)).toBe("slide-right");
  });
});
