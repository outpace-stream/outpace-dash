import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  CornerUpLeft,
  ExternalLink,
  GripVertical,
  Maximize,
  MoveDiagonal,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { Player } from "@/components/player/Player";
import { usePlayer, useWatchHref } from "@/components/player/PlayerProvider";
import { StreamStats } from "@/components/player/StreamStats";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { killStream } from "@/lib/engine-api";
import { WATCH_PATH } from "@/lib/play/search";
import { isInline, type OpenPlayer } from "@/lib/player-controller";
import {
  type Anchor,
  anchorOf,
  anchorPoint,
  type Box,
  clampPoint,
  DEFAULT_RATIO,
  dragWidth,
  fitWidth,
  fixedEdges,
  freePoint,
  moveForKey,
  popupArea,
  type ResizeDirection,
  readAnchor,
  readWidth,
  resizeForKey,
  type Size,
  saveAnchor,
  saveWidth,
  videoRatio,
  widthBounds,
} from "@/lib/player-popup";
import { cn } from "@/lib/utils";

/**
 * Moves `node` into `target`. `moveBefore` keeps media state by definition where it exists; a
 * plain `appendChild` of a connected node also keeps a playing video, since it never leaves the
 * document between two tasks.
 */
function moveInto(target: HTMLElement, node: HTMLElement) {
  const movable = target as HTMLElement & { moveBefore?: (node: Node, child: Node | null) => void };
  if (node.isConnected && target.isConnected && typeof movable.moveBefore === "function") {
    try {
      movable.moveBefore(node, null);
      return;
    } catch {
      // Fall through.
    }
  }
  target.appendChild(node);
}

function visibleRect(selector: string): DOMRect | null {
  let element: Element | null = null;
  try {
    element = document.querySelector(selector);
  } catch {
    return null; // A selector this browser does not support.
  }
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? rect : null;
}

/** The free area for the pop-up: the viewport minus the phone top bar and tab bar. */
function currentArea(): Box {
  return popupArea(
    { width: window.innerWidth, height: window.innerHeight },
    {
      // The phone top bar is the header just before the main area; both bars hide on wider screens.
      topBarBottom: visibleRect("header:has(~ #main)")?.bottom ?? null,
      tabBarTop: visibleRect('nav[aria-label="Tabs"]')?.top ?? null,
    },
  );
}

/** The boxes of the other pop-ups on screen that have a place. */
function otherPopups(frame: HTMLElement): Box[] {
  return [...document.querySelectorAll<HTMLElement>("[data-player-popup][data-placed]")]
    .filter((other) => other !== frame && other.offsetWidth > 0)
    .map((other) => other.getBoundingClientRect());
}

/**
 * Where a pop-up is pulled to resize it: its edges, and its corners above them. Only for a mouse
 * or pen; the move handle resizes from the keyboard and touch screens get a button in the header.
 */
const RESIZE_ZONES: { direction: ResizeDirection; className: string }[] = [
  { direction: { x: 0, y: -1 }, className: "inset-x-0 top-0 h-1 cursor-ns-resize" },
  { direction: { x: 0, y: 1 }, className: "inset-x-0 bottom-0 h-1 cursor-ns-resize" },
  { direction: { x: -1, y: 0 }, className: "inset-y-0 left-0 w-1 cursor-ew-resize" },
  { direction: { x: 1, y: 0 }, className: "inset-y-0 right-0 w-1 cursor-ew-resize" },
  { direction: { x: -1, y: -1 }, className: "top-0 left-0 size-3 cursor-nwse-resize" },
  { direction: { x: 1, y: -1 }, className: "top-0 right-0 size-3 cursor-nesw-resize" },
  { direction: { x: -1, y: 1 }, className: "bottom-0 left-0 size-3 cursor-nesw-resize" },
  { direction: { x: 1, y: 1 }, className: "right-0 bottom-0 size-3 cursor-nwse-resize" },
];

/**
 * Header buttons on touch screens: 44 px tall, sharing their row's width equally, so the
 * seven of them stay on one row at any pop-up width (about 36 px wide each at the 280 px minimum).
 */
const TOUCH_BUTTON =
  "pointer-coarse:h-11 pointer-coarse:w-auto pointer-coarse:min-w-0 pointer-coarse:flex-1";

function sizeOf(element: HTMLElement): Size {
  return { width: element.offsetWidth, height: element.offsetHeight };
}

/**
 * One player and its pop-up. The player renders through a portal into one container element that
 * is moved, never re-rendered elsewhere, between the page's slot and the pop-up, so the `<video>`
 * element and its hls.js instance survive navigation.
 */
export function PlayerWindow({ player, order }: { player: OpenPlayer; order: number }) {
  const { state, close, popOut, dock, raise, parkers, setHeading } = usePlayer();
  const { id } = player;
  const inline = isInline(state, id);
  const popup = !inline;
  const watchHref = useWatchHref();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [container] = useState(() => {
    const element = document.createElement("div");
    // Docked, it fills the slot's height (the pop-up body is a block, where this is inert).
    element.className = "flex min-h-0 min-w-0 flex-1 flex-col";
    element.dataset.testid = "player-container";
    return element;
  });
  const frameRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  /** The width the viewer chose; the shown width is this clamped to the window. */
  const widthRef = useRef<number>(0);
  if (widthRef.current === 0) widthRef.current = readWidth();
  const [ratio, setRatio] = useState(DEFAULT_RATIO);
  const resizeRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    width: number;
    direction: ResizeDirection;
  } | null>(null);
  /** Where the viewer put the pop-up; null until it first shows. */
  const anchorRef = useRef<Anchor | null>(null);
  const focusHandleRef = useRef(false);
  /** Set by Expand: once docked, focus goes to the inline player's Pop out button. */
  const focusDockedRef = useRef(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const hintId = useId();

  // The container lives in the slot when docked and in the pop-up otherwise.
  useLayoutEffect(() => {
    const target = inline ? state.slot : bodyRef.current;
    if (target && container.parentNode !== target) moveInto(target, container);
  }, [inline, state.slot, container]);

  // Passive, not layout: React tears down layout effects when a Suspense boundary above hides
  // its content, and removing the container then would detach (and pause) the video. Passive
  // effect cleanups run only when the window really closes.
  useEffect(() => {
    const park = (from: HTMLElement) => {
      const body = bodyRef.current;
      if (body && container.parentNode === from) moveInto(body, container);
    };
    parkers.add(park);
    return () => {
      parkers.delete(park);
      container.remove();
    };
  }, [parkers, container]);

  /**
   * Sizes the pop-up (the chosen width, clamped so the whole pop-up fits the free area with its
   * video at `ratio`) and puts it in its place, unless it is being dragged. Its first place is
   * the last one used, or a free one when another pop-up is there. Returns the width it shows, or
   * null when there is no frame.
   */
  const place = useCallback((): number | null => {
    const frame = frameRef.current;
    if (!frame) return null;
    const area = currentArea();
    const box = video?.parentElement;
    const shown = box && frame.contains(box) && box.offsetHeight > 0 ? box : null;
    // Everything but the video area: the header and any rows around the video.
    const chrome = shown ? frame.offsetHeight - shown.offsetHeight : 0;
    const bounds = widthBounds(area, chrome, shown ? ratio : null);
    const width = fitWidth(widthRef.current, bounds);
    if (frame.style.width !== `${width}px`) frame.style.width = `${width}px`;
    if (dragRef.current) return width;
    const size = sizeOf(frame);
    if (!anchorRef.current) {
      const preferred = anchorPoint(readAnchor(), size, area);
      // Beside the sidebar, not over it; the viewer can still drag it there.
      const main = document.getElementById("main")?.getBoundingClientRect().left ?? 0;
      const beside = { ...area, left: Math.max(area.left, main) };
      anchorRef.current = anchorOf(
        freePoint(preferred, size, beside, otherPopups(frame)),
        size,
        area,
      );
      frame.dataset.placed = "";
    }
    const point = anchorPoint(anchorRef.current, size, area);
    frame.style.left = `${point.left}px`;
    frame.style.top = `${point.top}px`;
    return width;
  }, [video, ratio]);

  useLayoutEffect(() => {
    if (!popup) return;
    place();
    const onResize = () => place();
    window.addEventListener("resize", onResize);
    // `place` writes the observed frame's width, so it runs in the next frame rather than inside
    // the observer's callback: a size change there would be an undelivered notification (the
    // "ResizeObserver loop" error).
    let pending = 0;
    const observer =
      typeof ResizeObserver === "function"
        ? new ResizeObserver(() => {
            if (pending) return;
            pending = requestAnimationFrame(() => {
              pending = 0;
              place();
            });
          })
        : null;
    const frame = frameRef.current;
    if (frame) observer?.observe(frame);
    return () => {
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
      if (pending) cancelAnimationFrame(pending);
    };
  }, [popup, place]);

  // A pop-up hidden mid-gesture (Expand) may never see the pointer's release: drop the gesture.
  useEffect(() => {
    if (popup) return;
    if (dragRef.current) {
      dragRef.current = null;
      setDragging(false);
    }
    if (resizeRef.current) {
      resizeRef.current = null;
      saveWidth(widthRef.current);
    }
  }, [popup]);

  // After Pop out, focus moves to the pop-up; after Expand, to the docked player. These run
  // after the player's own focus handling (child effects run first).
  useEffect(() => {
    if (popup && focusHandleRef.current) {
      focusHandleRef.current = false;
      handleRef.current?.focus();
    } else if (!popup && focusDockedRef.current) {
      focusDockedRef.current = false;
      container.querySelector<HTMLElement>('[data-player-action="pop-out"]')?.focus();
    }
  }, [popup, container]);

  // The video's own aspect ratio, once it reports one (and whenever it changes).
  useEffect(() => {
    setRatio(DEFAULT_RATIO);
    if (!video) return;
    const sync = () => setRatio(videoRatio(video.videoWidth, video.videoHeight));
    sync();
    video.addEventListener("loadedmetadata", sync);
    video.addEventListener("resize", sync);
    return () => {
      video.removeEventListener("loadedmetadata", sync);
      video.removeEventListener("resize", sync);
    };
  }, [video]);

  // The docked player sizes its frame from the same ratio; the container moves with the player.
  useLayoutEffect(() => {
    container.style.setProperty("--player-ratio", String(ratio));
  }, [container, ratio]);

  useEffect(() => {
    if (!video) return;
    const sync = () => setMuted(video.muted);
    sync();
    video.addEventListener("volumechange", sync);
    return () => video.removeEventListener("volumechange", sync);
  }, [video]);

  const title = player.heading ?? player.title ?? player.selector;

  const focusMain = () => document.getElementById("main")?.focus();
  /** After Close or Stop: the control that started playback when it is still there, else main. */
  const returnFocus = () => {
    const target = player.returnFocus?.() ?? null;
    if (target?.isConnected) target.focus();
    else focusMain();
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    const frame = frameRef.current;
    if (!frame || event.button !== 0) return;
    // No text selection or native drag: either would cancel the pointer stream mid-drag.
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    event.currentTarget.focus();
    const rect = frame.getBoundingClientRect();
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    const frame = frameRef.current;
    if (!drag || !frame || event.pointerId !== drag.pointerId) return;
    // The button went up without a release reaching the handle: the drag is over.
    if ((event.buttons & 1) === 0) {
      endDrag(event);
      return;
    }
    const point = clampPoint(
      { left: event.clientX - drag.x, top: event.clientY - drag.y },
      sizeOf(frame),
      currentArea(),
    );
    frame.style.left = `${point.left}px`;
    frame.style.top = `${point.top}px`;
  };
  /** Keeps the place on screen as the pop-up's own, and for the next pop-up. */
  const settlePlace = () => {
    const frame = frameRef.current;
    if (!frame || frame.offsetWidth === 0) return; // Hidden: it keeps its place.
    const { left, top } = frame.getBoundingClientRect();
    anchorRef.current = anchorOf({ left, top }, sizeOf(frame), currentArea());
    saveAnchor(anchorRef.current);
  };
  /** Ends a drag on release, cancel or lost capture: the pop-up stays where it is. */
  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current || event.pointerId !== dragRef.current.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    settlePlace();
  };
  const onHandleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const frame = frameRef.current;
    if (!frame) return;
    if (event.shiftKey) {
      resizeByKey(event);
      return;
    }
    const move = moveForKey(event.key);
    if (!move) return;
    event.preventDefault();
    const rect = frame.getBoundingClientRect();
    anchorRef.current = anchorOf(
      clampPoint(
        { left: rect.left + move.left, top: rect.top + move.top },
        sizeOf(frame),
        currentArea(),
      ),
      sizeOf(frame),
      currentArea(),
    );
    place();
    saveAnchor(anchorRef.current);
  };

  /**
   * Shows `width`, clamped, with the edges opposite `direction` still; the chosen width becomes
   * what shows, not how far past a limit.
   */
  const resize = (width: number, direction: ResizeDirection) => {
    const frame = frameRef.current;
    if (!frame) return;
    const { left, top } = frame.getBoundingClientRect();
    anchorRef.current = anchorOf(
      { left, top },
      sizeOf(frame),
      currentArea(),
      fixedEdges(direction),
    );
    widthRef.current = width;
    widthRef.current = place() ?? width;
  };
  const endedResize = () => {
    saveWidth(widthRef.current);
    settlePlace();
  };
  const resizeByKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = resizeForKey(event.key);
    const frame = frameRef.current;
    if (delta === null || !frame) return;
    event.preventDefault();
    resize(frame.offsetWidth + delta, { x: 1, y: 1 });
    endedResize();
  };
  const onResizeDown = (event: PointerEvent<HTMLElement>, direction: ResizeDirection) => {
    const frame = frameRef.current;
    if (!frame || event.button !== 0) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    resizeRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      width: frame.offsetWidth,
      direction,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onResizeMove = (event: PointerEvent<HTMLElement>) => {
    const start = resizeRef.current;
    if (!start || event.pointerId !== start.pointerId) return;
    // The button went up without a release reaching the zone: the resize is over.
    if ((event.buttons & 1) === 0) {
      endResize(event);
      return;
    }
    const { direction } = start;
    resize(
      dragWidth(start.width, event.clientX - start.x, event.clientY - start.y, direction, ratio),
      direction,
    );
  };
  /** Ends a resize on release, cancel or lost capture, and remembers the width. */
  const endResize = (event: PointerEvent<HTMLElement>) => {
    if (!resizeRef.current || event.pointerId !== resizeRef.current.pointerId) return;
    resizeRef.current = null;
    endedResize();
  };
  const resizeHandlers = (direction: ResizeDirection) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => onResizeDown(event, direction),
    onPointerMove: onResizeMove,
    onPointerUp: endResize,
    onPointerCancel: endResize,
    onLostPointerCapture: endResize,
  });

  const onFrameKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (!(event.target instanceof Node) || !frameRef.current?.contains(event.target)) return;
    event.preventDefault();
    focusMain();
  };

  const expand = () => {
    focusDockedRef.current = true;
    dock(id);
    if (router.state.location.pathname !== WATCH_PATH) void navigate({ to: WATCH_PATH });
  };
  const closePlayer = () => {
    // Focus moves first, while the player's controls are still there to leave from.
    returnFocus();
    close(id);
  };
  /** The new tab takes over; closing waits for the browser to follow the link. */
  const movedToTab = () => {
    setTimeout(closePlayer, 0);
  };
  const toggleMute = () => {
    if (video) video.muted = !video.muted;
  };
  const fullscreen = () => {
    if (!video) return;
    if (typeof video.requestFullscreen === "function") {
      video.requestFullscreen().catch(() => {});
    } else {
      (
        video as HTMLVideoElement & { webkitEnterFullscreen?: () => void }
      ).webkitEnterFullscreen?.();
    }
  };
  const stopStream = async () => {
    setStopping(true);
    setStopError(null);
    try {
      await killStream(player.engine.id, player.network, player.selector);
    } catch (error) {
      setStopError(error instanceof Error ? error.message : "unknown error");
      setStopping(false);
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["engine", player.engine.id] });
    setStopping(false);
    setConfirmStop(false);
    closePlayer();
  };

  return (
    <>
      {createPortal(
        <Player
          key={player.token}
          engine={player.engine}
          network={player.network}
          selector={player.selector}
          title={player.title}
          variant={popup ? "popup" : "inline"}
          onClose={closePlayer}
          onPopOut={() => {
            focusHandleRef.current = true;
            popOut(id);
          }}
          newTabHref={watchHref(player)}
          onNewTab={movedToTab}
          returnFocus={() => player.returnFocus?.() ?? null}
          onVideo={setVideo}
          // Docked only: nothing polls for it while the player is popped out.
          footer={
            popup ? null : (
              <StreamStats
                engineId={player.engine.id}
                network={player.network}
                selector={player.selector}
              />
            )
          }
          onHeading={(text) => setHeading(player.token, text)}
        />,
        container,
      )}
      <section
        ref={frameRef}
        aria-label={`Pop-up player: ${title}`}
        data-testid="player-popup"
        data-player-popup
        // Docked, the frame stays in the DOM as the place the player is parked while moving.
        hidden={!popup}
        onKeyDown={onFrameKeyDown}
        onPointerDownCapture={() => raise(id)}
        onFocusCapture={() => raise(id)}
        // The video area takes this ratio; the width is set by `place`.
        style={{ "--player-ratio": String(ratio), zIndex: order } as CSSProperties}
        className={cn(
          "fixed w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-2xl",
          popup ? "flex" : "hidden",
        )}
      >
        {/* On touch screens the buttons get a row of their own below the title, 44 px tall. */}
        <div className="flex min-w-0 items-center gap-1 border-b p-1 pointer-coarse:flex-wrap pointer-coarse:gap-x-0.5">
          <button
            ref={handleRef}
            type="button"
            aria-label={`Move player: ${title}`}
            aria-describedby={hintId}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onKeyDown={onHandleKeyDown}
            data-testid="player-popup-handle"
            className={cn(
              "flex min-w-0 flex-1 touch-none items-center pointer-coarse:order-first pointer-coarse:basis-full gap-1 rounded-md py-1 pr-1 text-left outline-none select-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
              dragging ? "cursor-grabbing" : "cursor-grab",
            )}
          >
            <GripVertical aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{title}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {player.engine.name}
              </span>
            </span>
          </button>
          <span id={hintId} className="sr-only">
            Drag, or use the arrow keys, to move the player. Hold Shift with the arrow keys to
            resize it.
          </span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={`size-8 ${TOUCH_BUTTON}`}
            aria-label="Expand player"
            title="Back to the Now playing page"
            onClick={expand}
          >
            <CornerUpLeft aria-hidden />
          </Button>
          <Button
            asChild
            size="icon"
            variant="ghost"
            className={`size-8 ${TOUCH_BUTTON}`}
            title="Move to a new browser tab"
          >
            <a
              href={watchHref(player)}
              target="_blank"
              rel="noopener"
              aria-label="Open in new tab"
              onClick={movedToTab}
            >
              <ExternalLink aria-hidden />
            </a>
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={`size-8 ${TOUCH_BUTTON}`}
            aria-label={muted ? "Unmute" : "Mute"}
            aria-pressed={muted}
            disabled={!video}
            onClick={toggleMute}
          >
            {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={`size-8 ${TOUCH_BUTTON}`}
            aria-label="Fullscreen"
            disabled={!video}
            onClick={fullscreen}
          >
            <Maximize aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={`size-8 ${TOUCH_BUTTON} text-destructive hover:bg-destructive/15 hover:text-destructive`}
            aria-label="Stop stream"
            title="Stop the stream on the engine"
            onClick={() => {
              setStopError(null);
              setConfirmStop(true);
            }}
          >
            <Square aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className={`size-8 ${TOUCH_BUTTON}`}
            aria-label="Close player"
            title="Close: stop playing here"
            onClick={closePlayer}
          >
            <X aria-hidden />
          </Button>
          <button
            type="button"
            aria-label="Resize player"
            aria-describedby={hintId}
            {...resizeHandlers({ x: 1, y: -1 })}
            onKeyDown={resizeByKey}
            data-testid="player-popup-resize"
            className={cn(
              "hidden shrink-0 touch-none items-center justify-center rounded-md text-muted-foreground outline-none select-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:flex",
              TOUCH_BUTTON,
            )}
          >
            <MoveDiagonal aria-hidden className="size-4" />
          </button>
        </div>
        <div ref={bodyRef} className="min-w-0" />
        {RESIZE_ZONES.map(({ direction, className }) => (
          <div
            key={`${direction.x},${direction.y}`}
            aria-hidden
            data-resize={`${direction.x},${direction.y}`}
            {...resizeHandlers(direction)}
            className={cn("absolute touch-none pointer-coarse:hidden", className)}
          />
        ))}
      </section>
      <AlertDialog
        open={confirmStop}
        onOpenChange={(open) => (open || stopping ? undefined : setConfirmStop(false))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop {title}?</AlertDialogTitle>
            <AlertDialogDescription>
              This force-stops the stream on {player.engine.name} for every viewer, then closes the
              player. Close only stops playing it here.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {stopError ? (
            <p role="alert" className="break-words text-sm text-destructive">
              Could not stop the stream: {stopError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={stopping}>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={stopping}
              onClick={() => void stopStream()}
            >
              {stopping ? "Stopping…" : "Stop stream"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
