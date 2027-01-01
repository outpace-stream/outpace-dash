/**
 * Pop-up placement for the shared players (its own module, so the shell's main chunk carries only
 * the controller state).
 */

// Pop-up placement. A pop-up rests where the viewer puts it in the free area (the viewport minus
// the phone bars and a margin).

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

/**
 * A pop-up's place, measured from the area's nearer edges: a pop-up at the right or bottom stays
 * there when the window or its own size changes.
 */
export interface Anchor {
  side: "left" | "right";
  edge: "top" | "bottom";
  /** Distance from `side` and from `edge`. */
  x: number;
  y: number;
}

export const DEFAULT_ANCHOR: Anchor = { side: "right", edge: "bottom", x: 0, y: 0 };

/** The anchor of a box at `point`, from the nearer edges unless `from` names them. */
export function anchorOf(
  point: Point,
  size: Size,
  area: Box,
  from?: Pick<Anchor, "side" | "edge">,
): Anchor {
  const x = { left: point.left - area.left, right: area.right - point.left - size.width };
  const y = { top: point.top - area.top, bottom: area.bottom - point.top - size.height };
  const side = from?.side ?? (x.left < x.right ? "left" : "right");
  const edge = from?.edge ?? (y.top < y.bottom ? "top" : "bottom");
  return { side, edge, x: x[side], y: y[edge] };
}

/** Where a box of `size` goes for `anchor`, kept inside `area`. */
export function anchorPoint(anchor: Anchor, size: Size, area: Box): Point {
  return clampPoint(
    {
      left: anchor.side === "left" ? area.left + anchor.x : area.right - anchor.x - size.width,
      top: anchor.edge === "top" ? area.top + anchor.y : area.bottom - anchor.y - size.height,
    },
    size,
    area,
  );
}

/** How far a new pop-up shifts from one it has to overlap. */
export const CASCADE_STEP = 32;

/**
 * A place for a new pop-up: `preferred` when it covers none of the `taken` boxes, else the first
 * free place in `area` from the bottom right, row by row, else shifted from `preferred` so that every title
 * bar below it stays in reach.
 */
export function freePoint(preferred: Point, size: Size, area: Box, taken: Box[]): Point {
  const covers = (point: Point) =>
    taken.some(
      (box) =>
        point.left < box.right &&
        point.left + size.width > box.left &&
        point.top < box.bottom &&
        point.top + size.height > box.top,
    );
  if (!covers(preferred)) return preferred;
  for (
    let { bottom } = area;
    bottom - size.height >= area.top;
    bottom -= size.height + POPUP_MARGIN
  ) {
    for (
      let { right } = area;
      right - size.width >= area.left;
      right -= size.width + POPUP_MARGIN
    ) {
      const point = { left: right - size.width, top: bottom - size.height };
      if (!covers(point)) return point;
    }
  }
  const rows = Math.max(1, Math.floor((area.bottom - area.top - size.height) / CASCADE_STEP) + 1);
  const columns = Math.max(1, Math.floor((area.right - area.left - size.width) / CASCADE_STEP) + 1);
  for (let step = 0; step < rows * columns; step += 1) {
    // Down and to the right from the top left, one column over for every full run of rows.
    const row = step % rows;
    const column = (row + Math.floor(step / rows)) % columns;
    const point = {
      left: area.left + column * CASCADE_STEP,
      top: area.top + row * CASCADE_STEP,
    };
    const hidden = taken.some(
      (box) =>
        Math.abs(box.left - point.left) < CASCADE_STEP / 2 &&
        Math.abs(box.top - point.top) < CASCADE_STEP / 2,
    );
    if (!hidden) return point;
  }
  return preferred;
}

/** Pixels per arrow key press on the move handle (Shift resizes instead, by the same step). */
export const MOVE_STEP = 32;

/** The move for an arrow key, or null for any other key. */
export function moveForKey(key: string): { left: number; top: number } | null {
  switch (key) {
    case "ArrowUp":
      return { left: 0, top: -MOVE_STEP };
    case "ArrowDown":
      return { left: 0, top: MOVE_STEP };
    case "ArrowLeft":
      return { left: -MOVE_STEP, top: 0 };
    case "ArrowRight":
      return { left: MOVE_STEP, top: 0 };
    default:
      return null;
  }
}

export const ANCHOR_KEY = "outpace-dash:player-place";

/** Where the viewer last left a pop-up this session; sessionStorage may be missing or throw. */
export function readAnchor(): Anchor {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(ANCHOR_KEY) ?? "null");
    return (saved?.side === "left" || saved?.side === "right") &&
      (saved.edge === "top" || saved.edge === "bottom") &&
      Number.isFinite(saved.x) &&
      Number.isFinite(saved.y)
      ? { side: saved.side, edge: saved.edge, x: saved.x, y: saved.y }
      : DEFAULT_ANCHOR;
  } catch {
    return DEFAULT_ANCHOR;
  }
}

export function saveAnchor(anchor: Anchor): void {
  try {
    window.sessionStorage.setItem(ANCHOR_KEY, JSON.stringify(anchor));
  } catch {
    // Remembered for this page load only.
  }
}

// Pop-up size. The user picks a width; the height follows from the video's aspect ratio plus the
// chrome (the header and any rows around the video), so the video area always keeps its ratio.

export const MIN_POPUP_WIDTH = 280;
export const DEFAULT_POPUP_WIDTH = 352;
export const DEFAULT_RATIO = 16 / 9;
/** Pixels per arrow key press when resizing. */
export const RESIZE_STEP = 32;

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
 * The part of the frame a resize pulls: `x` -1 for the left edge, 1 for the right one, 0 for
 * neither, and `y` the same for top and bottom. The opposite edge or corner stays where it is.
 */
export interface ResizeDirection {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}

/** The edges that stay put while resizing toward `direction`. */
export function fixedEdges(direction: ResizeDirection): Pick<Anchor, "side" | "edge"> {
  return {
    side: direction.x < 0 ? "right" : "left",
    edge: direction.y < 0 ? "bottom" : "top",
  };
}

/**
 * The width after dragging by (`dx`, `dy`) from `start`: whichever axis asks for the bigger
 * change wins, the vertical one converted to width through the ratio.
 */
export function dragWidth(
  start: number,
  dx: number,
  dy: number,
  direction: ResizeDirection,
  ratio: number,
): number {
  const byX = dx * direction.x;
  const byY = dy * direction.y * ratio;
  return start + (Math.abs(byX) >= Math.abs(byY) ? byX : byY);
}

/** The width change for a key: right and down grow, left and up shrink; null for other keys. */
export function resizeForKey(key: string): number | null {
  if (key === "ArrowRight" || key === "ArrowDown") return RESIZE_STEP;
  if (key === "ArrowLeft" || key === "ArrowUp") return -RESIZE_STEP;
  return null;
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
