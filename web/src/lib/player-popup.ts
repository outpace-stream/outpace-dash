/**
 * Pop-up placement for the shared player (its own module, so the shell's main chunk carries only
 * the controller state).
 */

// Pop-up placement. The pop-up rests in a corner of the free area (the viewport minus the phone
// bars and a margin) and snaps to the nearest corner after a drag.

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export const CORNERS: readonly Corner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];

export const DEFAULT_CORNER: Corner = "bottom-right";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  left: number;
  top: number;
}

export const POPUP_MARGIN = 12;

/**
 * The area the pop-up may occupy: the viewport inset by `margin`, below the phone top bar and
 * above the phone tab bar when they show (`topBarBottom`, `tabBarTop`; null when hidden).
 */
export function popupArea(
  viewport: Size,
  bars: { topBarBottom: number | null; tabBarTop: number | null },
  margin = POPUP_MARGIN,
): Box {
  return {
    left: margin,
    top: (bars.topBarBottom ?? 0) + margin,
    right: viewport.width - margin,
    bottom: (bars.tabBarTop ?? viewport.height) - margin,
  };
}

/**
 * Keeps a box of `size` at `point` inside `area`. When it is too tall, the bottom edge wins (the
 * phone tab bar stays uncovered; the top bar may be overlapped), but never above the viewport.
 */
export function clampPoint(point: Point, size: Size, area: Box): Point {
  const left = Math.max(area.left, Math.min(point.left, area.right - size.width));
  const top = Math.max(0, Math.min(area.bottom - size.height, Math.max(area.top, point.top)));
  return { left, top };
}

export function cornerPoint(corner: Corner, size: Size, area: Box): Point {
  const left = corner.endsWith("left") ? area.left : area.right - size.width;
  const top = corner.startsWith("top") ? area.top : area.bottom - size.height;
  return clampPoint({ left, top }, size, area);
}

/** The corner nearest to the centre of a box at `point`. */
export function nearestCorner(point: Point, size: Size, area: Box): Corner {
  const x = point.left + size.width / 2;
  const y = point.top + size.height / 2;
  const vertical = y < (area.top + area.bottom) / 2 ? "top" : "bottom";
  const horizontal = x < (area.left + area.right) / 2 ? "left" : "right";
  return `${vertical}-${horizontal}`;
}

/** The corner an arrow key moves to, or null for any other key. */
export function cornerForKey(corner: Corner, key: string): Corner | null {
  const [vertical, horizontal] = corner.split("-") as ["top" | "bottom", "left" | "right"];
  switch (key) {
    case "ArrowUp":
      return `top-${horizontal}`;
    case "ArrowDown":
      return `bottom-${horizontal}`;
    case "ArrowLeft":
      return `${vertical}-left`;
    case "ArrowRight":
      return `${vertical}-right`;
    default:
      return null;
  }
}

export const CORNER_KEY = "outpace-dash:player-corner";

/** The pop-up's corner for this session; sessionStorage may be missing or throw. */
export function readCorner(): Corner {
  try {
    const saved = window.sessionStorage.getItem(CORNER_KEY);
    return CORNERS.includes(saved as Corner) ? (saved as Corner) : DEFAULT_CORNER;
  } catch {
    return DEFAULT_CORNER;
  }
}

export function saveCorner(corner: Corner): void {
  try {
    window.sessionStorage.setItem(CORNER_KEY, corner);
  } catch {
    // Remembered for this page load only.
  }
}

// Pop-up size. The user picks a width; the height follows from the video's aspect ratio plus the
// chrome (the header and any rows around the video), so the video area always keeps its ratio.

export const MIN_POPUP_WIDTH = 240;
export const DEFAULT_POPUP_WIDTH = 352;
export const DEFAULT_RATIO = 16 / 9;
/** Pixels per arrow key press on the resize handle (Shift: `RESIZE_STEP * 4`). */
export const RESIZE_STEP = 16;

/** `videoWidth / videoHeight` once the stream reports them, else 16:9. */
export function videoRatio(width: number, height: number): number {
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? width / height
    : DEFAULT_RATIO;
}

/**
 * The widths the pop-up may take in `area`. `chrome` is its height outside the video area;
 * `ratio` is null when no video shows (a fallback), and only the area's width bounds it then.
 * The minimum gives way to a narrower area; the maximum keeps the whole pop-up inside the area,
 * but never below the minimum (a too-short area is overlapped at the top, as `clampPoint` does).
 */
export function widthBounds(
  area: Box,
  chrome: number,
  ratio: number | null,
  min = MIN_POPUP_WIDTH,
): { min: number; max: number } {
  const areaWidth = Math.max(0, Math.floor(area.right - area.left));
  const lower = Math.min(min, areaWidth);
  let upper = areaWidth;
  if (ratio !== null) {
    upper = Math.min(upper, Math.floor((area.bottom - area.top - chrome) * ratio));
  }
  return { min: lower, max: Math.max(lower, upper) };
}

/** The width to show for a chosen `width`, rounded to whole pixels and clamped to `bounds`. */
export function fitWidth(width: number, bounds: { min: number; max: number }): number {
  const wanted = Number.isFinite(width) ? Math.round(width) : DEFAULT_POPUP_WIDTH;
  return Math.max(bounds.min, Math.min(bounds.max, wanted));
}

/** The pop-up's height at `width`: the chrome plus a video area of `ratio`. */
export function popupHeight(width: number, ratio: number, chrome: number): number {
  return chrome + width / ratio;
}

/**
 * The handle's side of the pop-up: the corner away from the docked one, so it grows toward the
 * middle of the window. `x` and `y` are +1 when moving the pointer right or down grows it.
 */
export function resizeDirection(corner: Corner): { side: "left" | "right"; x: 1 | -1; y: 1 | -1 } {
  const right = corner.endsWith("right");
  return {
    side: right ? "left" : "right",
    x: right ? -1 : 1,
    y: corner.startsWith("bottom") ? -1 : 1,
  };
}

/**
 * The width after dragging the handle by (`dx`, `dy`) from `start`: whichever axis asks for the
 * bigger change wins, the vertical one converted to width through the ratio.
 */
export function dragWidth(
  start: number,
  dx: number,
  dy: number,
  corner: Corner,
  ratio: number,
): number {
  const direction = resizeDirection(corner);
  const byX = dx * direction.x;
  const byY = dy * direction.y * ratio;
  return start + (Math.abs(byX) >= Math.abs(byY) ? byX : byY);
}

/**
 * The width change for a key on the focused handle, or null for other keys. An arrow pointing
 * away from the docked corner grows the pop-up, toward it shrinks it.
 */
export function resizeKeyDelta(corner: Corner, key: string, shift: boolean): number | null {
  const direction = resizeDirection(corner);
  const step = shift ? RESIZE_STEP * 4 : RESIZE_STEP;
  switch (key) {
    case "ArrowLeft":
      return -direction.x * step;
    case "ArrowRight":
      return direction.x * step;
    case "ArrowUp":
      return -direction.y * step;
    case "ArrowDown":
      return direction.y * step;
    default:
      return null;
  }
}

export const WIDTH_KEY = "outpace-dash:player-width";

/** The chosen pop-up width; localStorage may be missing or throw. */
export function readWidth(): number {
  try {
    const saved = Number(window.localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(saved) && saved > 0 ? saved : DEFAULT_POPUP_WIDTH;
  } catch {
    return DEFAULT_POPUP_WIDTH;
  }
}

export function saveWidth(width: number): void {
  try {
    window.localStorage.setItem(WIDTH_KEY, String(Math.round(width)));
  } catch {
    // Remembered for this page load only.
  }
}
