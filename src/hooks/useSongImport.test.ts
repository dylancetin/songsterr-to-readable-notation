import { describe, expect, test } from "bun:test";
import { describeImportFailure } from "./useSongImport";
import type { ImportIntent } from "./useSongImport";

const songRequest = { kind: "song", url: "https://www.songsterr.com/a/wsa/x-tab-s31795" } as ImportIntent;
const partRequest: ImportIntent = { kind: "track", url: "https://www.songsterr.com/a/wsa/x-tab-s31795", partId: 5, name: "French Horn" };

describe("describeImportFailure", () => {
  test("doesn't repeat an HTTP status the server message already names (RF20)", () => {
    const failure = describeImportFailure(502, "Songsterr song page could not be loaded (HTTP 404).", songRequest);
    expect(failure.detail).toBe("Songsterr song page could not be loaded (HTTP 404).");
    expect(failure.message).toContain("no song at that link");
    expect(failure.retry).toBeNull();
  });

  test("appends the response status when the message has none", () => {
    const failure = describeImportFailure(504, "Songsterr part revision timed out after 15 seconds.", partRequest);
    expect(failure.detail).toBe("Songsterr part revision timed out after 15 seconds. (HTTP 504)");
    expect(failure.message).toBe("Songsterr didn't respond in time.");
    expect(failure.retry).toBe(partRequest);
  });

  test("falls back to the bare status without a message", () => {
    expect(describeImportFailure(500, null, songRequest).detail).toBe("HTTP 500");
  });
});
