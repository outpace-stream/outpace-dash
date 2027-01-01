import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ANCHOR_KEY,
  anchorOf,
  anchorPoint,
  clampPoint,
  DEFAULT_ANCHOR,
  DEFAULT_POPUP_WIDTH,
  DEFAULT_RATIO,
  dragWidth,
  fitWidth,
  fixedEdges,
  freePoint,
  MIN_POPUP_WIDTH,
  MOVE_STEP,
  moveForKey,
  popupArea,
  popupHeight,
  RESIZE_STEP,
  readAnchor,
  readWidth,
  resizeForKey,
  saveAnchor,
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

describe("placement", () => {
  const size = { width: 300, height: 200 };
  const phone = popupArea({ width: 360, height: 760 }, { topBarBottom: 52, tabBarTop: 688 });

  afterEach(() => window.sessionStorage.clear());

  it("keeps clear of the phone bars", () => {
    expect(phone).toEqual({ left: 12, top: 64, right: 348, bottom: 676 });
    expect(anchorPoint(DEFAULT_ANCHOR, size, phone)).toEqual({ left: 48, top: 476 });
  });

  it("clamps a drag to the free area", () => {
    expect(clampPoint({ left: -50, top: 900 }, size, phone)).toEqual({ left: 12, top: 476 });
    expect(clampPoint({ left: 5000, top: -10 }, size, desktop)).toEqual({ left: 968, top: 12 });
    // Too tall for the free area: the tab bar stays uncovered, the top bar may be overlapped.
    expect(clampPoint({ left: 40, top: 40 }, { width: 300, height: 640 }, phone)).toEqual({
      left: 40,
      top: 36,
    });
    // Taller than the viewport: the top edge stays on screen.
    expect(clampPoint({ left: 40, top: 40 }, { width: 400, height: 900 }, phone)).toEqual({
      left: 12,
      top: 0,
    });
  });

  it("stays anywhere, measured from the nearer edges", () => {
    const point = { left: 700, top: 130 };
    const anchor = anchorOf(point, size, desktop);
    expect(anchor).toEqual({ side: "right", edge: "top", x: 268, y: 118 });
    expect(anchorPoint(anchor, size, desktop)).toEqual(point);
    // A wider window keeps the distance to the right edge, a small one keeps it inside.
    const wide = popupArea({ width: 1600, height: 800 }, { topBarBottom: null, tabBarTop: null });
    expect(anchorPoint(anchor, size, wide)).toEqual({ left: 1020, top: 130 });
    expect(anchorPoint(anchor, size, phone)).toEqual({ left: 12, top: 182 });
  });

  it("puts a new pop-up beside the others while there is room, then shifts it", () => {
    const at = (left: number, top: number) => ({ left, top, right: left + 300, bottom: top + 200 });
    const preferred = { left: 968, top: 588 };
    expect(freePoint(preferred, size, desktop, [])).toEqual(preferred);
    expect(freePoint(preferred, size, desktop, [at(968, 588)])).toEqual({ left: 656, top: 588 });
    const taken: ReturnType<typeof at>[] = [];
    for (let count = 0; count < 60; count += 1) {
      const point = freePoint(preferred, size, desktop, taken);
      expect(clampPoint(point, size, desktop)).toEqual(point);
      // Never exactly on top of another one: its title bar stays in reach.
      expect(taken.some((box) => box.left === point.left && box.top === point.top)).toBe(false);
      taken.push(at(point.left, point.top));
    }
  });

  it("moves with arrow keys", () => {
    expect(moveForKey("ArrowUp")).toEqual({ left: 0, top: -MOVE_STEP });
    expect(moveForKey("ArrowRight")).toEqual({ left: MOVE_STEP, top: 0 });
    expect(moveForKey("Enter")).toBeNull();
  });

  it("remembers the place for the session and ignores junk", () => {
    expect(readAnchor()).toEqual(DEFAULT_ANCHOR);
    const anchor = { side: "left", edge: "top", x: 40, y: 8 } as const;
    saveAnchor(anchor);
    expect(readAnchor()).toEqual(anchor);
    for (const junk of ["{", '"x"', '{"side":"left"}', '{"side":"up","edge":"top","x":1,"y":1}']) {
      window.sessionStorage.setItem(ANCHOR_KEY, junk);
      expect(readAnchor()).toEqual(DEFAULT_ANCHOR);
    }
  });
});

describe("resizing", () => {
  it("keeps the edges opposite the pulled one still", () => {
    expect(fixedEdges({ x: 1, y: 1 })).toEqual({ side: "left", edge: "top" });
    expect(fixedEdges({ x: -1, y: -1 })).toEqual({ side: "right", edge: "bottom" });
    expect(fixedEdges({ x: 0, y: -1 })).toEqual({ side: "left", edge: "bottom" });
  });

  it("grows when pulled outward", () => {
    expect(dragWidth(320, -80, 0, { x: -1, y: -1 }, 16 / 9)).toBe(400);
    expect(dragWidth(320, 80, 0, { x: -1, y: -1 }, 16 / 9)).toBe(240);
    // Vertical movement counts through the ratio when it is the bigger change.
    expect(dragWidth(320, 10, 90, { x: 1, y: 1 }, 16 / 9)).toBeCloseTo(480);
    // A side ignores movement along it.
    expect(dragWidth(320, 10, 90, { x: 1, y: 0 }, 16 / 9)).toBe(330);
  });

  it("maps arrow keys to steps", () => {
    expect(resizeForKey("ArrowRight")).toBe(RESIZE_STEP);
    expect(resizeForKey("ArrowDown")).toBe(RESIZE_STEP);
    expect(resizeForKey("ArrowLeft")).toBe(-RESIZE_STEP);
    expect(resizeForKey("Enter")).toBeNull();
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
