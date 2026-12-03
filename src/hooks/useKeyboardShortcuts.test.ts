import { describe, expect, test } from "bun:test";
import { KEYBOARD_SHORTCUTS, ownsKeys, spaceAction } from "./useKeyboardShortcuts";

describe("Space (RF1)", () => {
  test("mouse-click Slower, then Space: plays and releases the button instead of slowing down again", () => {
    // Focus came from a pointer press (tracked by the hook).
    expect(spaceAction("activation", false)).toBe("toggle-blur");
  });

  test("Tab to Copy link, then Space: the button is activated natively, playback untouched", () => {
    expect(spaceAction("activation", true)).toBe("native");
  });

  test("keyboard-focused tabs, radios and options keep their native Space", () => {
    expect(spaceAction("widget", true)).toBe("native");
    expect(spaceAction("widget", false)).toBe("toggle-blur");
  });

  test("sliders have no native Space: it always plays, and a clicked slider lets go of the arrows", () => {
    expect(spaceAction("arrows", true)).toBe("toggle");
    expect(spaceAction("arrows", false)).toBe("toggle-blur");
  });

  test("nothing focused, a heading or a bar in the score: play/pause", () => {
    expect(spaceAction(null, false)).toBe("toggle");
    expect(spaceAction(null, true)).toBe("toggle");
  });

  test("typing is never interrupted", () => {
    expect(spaceAction("text", false)).toBe("native");
  });

  test("non-elements own nothing", () => {
    expect(ownsKeys(null)).toBeNull();
  });
});

describe("documented shortcuts", () => {
  test("list the loop, skip and speed behaviour the keys actually have", () => {
    const actions = Object.fromEntries(KEYBOARD_SHORTCUTS.map((entry) => [entry.keys.join(" "), entry.action]));
    expect(actions.L).toBe("Loop this section / clear loop");
    expect(actions.S).toBe("Skip a long rest");
    expect(actions["− +"]).toContain("40–125 %");
  });
});
