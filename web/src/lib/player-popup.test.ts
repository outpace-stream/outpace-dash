import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_POPUP_WIDTH,
  DEFAULT_RATIO,
  dragWidth,
  fitWidth,
  MIN_POPUP_WIDTH,
  popupArea,
  popupHeight,
  RESIZE_STEP,
  readWidth,
  resizeDirection,
  resizeKeyDelta,
  saveWidth,
  videoRatio,
  WIDTH_KEY,
  widthBounds,
} from "@/lib/player-popup";

const desktop = popupArea({ width: 1280, height: 800 }, { topBarBottom: null, tabBarTop: null });

describe("videoRatio", () => {
  it("uses the video's own size once known", () => {
    expect(videoRatio(1920, 1080)).toBeCloseTo(16 / 9);
    expect(videoRatio(720, 576)).toBeCloseTo(1.25);
    expect(videoRatio(1080, 1920)).toBeCloseTo(9 / 16);
  });

  it("falls back to 16:9 before metadata", () => {
    expect(videoRatio(0, 0)).toBe(DEFAULT_RATIO);
    expect(videoRatio(1920, 0)).toBe(DEFAULT_RATIO);
    expect(videoRatio(Number.NaN, 1080)).toBe(DEFAULT_RATIO);
  });
});

describe("popupHeight", () => {
  it("adds the chrome on top of the video area", () => {
    expect(popupHeight(320, 16 / 9, 41)).toBe(41 + 180);
    expect(popupHeight(300, 4 / 3, 0)).toBe(225);
  });
});

describe("widthBounds and fitWidth", () => {
  it("keeps the minimum and grows up to the area's width", () => {
    const bounds = widthBounds(desktop, 41, 16 / 9);
    expect(bounds.min).toBe(MIN_POPUP_WIDTH);
    // 1256 wide, 776 tall: (776 - 41) * 16/9 = 1306 is more than the width allows.
    expect(bounds.max).toBe(1256);
    expect(fitWidth(100, bounds)).toBe(MIN_POPUP_WIDTH);
    expect(fitWidth(5000, bounds)).toBe(1256);
    expect(fitWidth(500.4, bounds)).toBe(500);
  });

  it("limits the width so the whole pop-up fits a short area", () => {
    const area = popupArea({ width: 1280, height: 400 }, { topBarBottom: null, tabBarTop: null });
    const chrome = 41;
    const bounds = widthBounds(area, chrome, 16 / 9);
    expect(bounds.max).toBe(Math.floor((376 - chrome) * (16 / 9)));
    expect(popupHeight(bounds.max, 16 / 9, chrome)).toBeLessThanOrEqual(376);
    // A tall video needs even less width.
    const taller = popupArea({ width: 1280, height: 600 }, { topBarBottom: null, tabBarTop: null });
    const portrait = widthBounds(taller, chrome, 9 / 16);
    expect(portrait.max).toBe(Math.floor((576 - chrome) * (9 / 16)));
    expect(popupHeight(portrait.max, 9 / 16, chrome)).toBeLessThanOrEqual(576);
  });

  it("lets the minimum give way to a narrow window", () => {
    const area = popupArea({ width: 200, height: 760 }, { topBarBottom: null, tabBarTop: null });
    const bounds = widthBounds(area, 41, 16 / 9);
    expect(bounds).toEqual({ min: 176, max: 176 });
    expect(fitWidth(DEFAULT_POPUP_WIDTH, bounds)).toBe(176);
  });

  it("never goes below the minimum for a very short area", () => {
    const area = popupArea({ width: 1280, height: 150 }, { topBarBottom: null, tabBarTop: null });
    expect(widthBounds(area, 41, 16 / 9)).toEqual({ min: MIN_POPUP_WIDTH, max: MIN_POPUP_WIDTH });
  });

  it("bounds only by the width when no video shows", () => {
    const area = popupArea({ width: 1280, height: 150 }, { topBarBottom: null, tabBarTop: null });
    expect(widthBounds(area, 300, null)).toEqual({ min: MIN_POPUP_WIDTH, max: 1256 });
  });

  it("uses the default for a width that is not a number", () => {
    expect(fitWidth(Number.NaN, widthBounds(desktop, 41, 16 / 9))).toBe(DEFAULT_POPUP_WIDTH);
  });
});

describe("resizing from the handle", () => {
  it("puts the handle away from the docked corner", () => {
    expect(resizeDirection("bottom-right")).toEqual({ side: "left", x: -1, y: -1 });
    expect(resizeDirection("bottom-left")).toEqual({ side: "right", x: 1, y: -1 });
    expect(resizeDirection("top-right")).toEqual({ side: "left", x: -1, y: 1 });
    expect(resizeDirection("top-left")).toEqual({ side: "right", x: 1, y: 1 });
  });

  it("grows when dragged away from the docked corner", () => {
    expect(dragWidth(320, -80, 0, "bottom-right", 16 / 9)).toBe(400);
    expect(dragWidth(320, 80, 0, "bottom-right", 16 / 9)).toBe(240);
    expect(dragWidth(320, 80, 0, "top-left", 16 / 9)).toBe(400);
    // Vertical movement counts through the ratio when it is the bigger change.
    expect(dragWidth(320, -10, -90, "bottom-right", 16 / 9)).toBeCloseTo(480);
  });

  it("maps arrow keys to steps", () => {
    expect(resizeKeyDelta("bottom-right", "ArrowLeft", false)).toBe(RESIZE_STEP);
    expect(resizeKeyDelta("bottom-right", "ArrowUp", false)).toBe(RESIZE_STEP);
    expect(resizeKeyDelta("bottom-right", "ArrowRight", false)).toBe(-RESIZE_STEP);
    expect(resizeKeyDelta("bottom-right", "ArrowDown", true)).toBe(-RESIZE_STEP * 4);
    expect(resizeKeyDelta("top-left", "ArrowRight", false)).toBe(RESIZE_STEP);
    expect(resizeKeyDelta("top-left", "ArrowDown", false)).toBe(RESIZE_STEP);
    expect(resizeKeyDelta("top-left", "Enter", false)).toBeNull();
  });
});

describe("remembered width", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("round-trips through localStorage", () => {
    expect(readWidth()).toBe(DEFAULT_POPUP_WIDTH);
    saveWidth(480.6);
    expect(window.localStorage.getItem(WIDTH_KEY)).toBe("481");
    expect(readWidth()).toBe(481);
  });

  it("ignores junk and survives storage that throws", () => {
    window.localStorage.setItem(WIDTH_KEY, "wide");
    expect(readWidth()).toBe(DEFAULT_POPUP_WIDTH);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(readWidth()).toBe(DEFAULT_POPUP_WIDTH);
    expect(() => saveWidth(300)).not.toThrow();
  });
});
