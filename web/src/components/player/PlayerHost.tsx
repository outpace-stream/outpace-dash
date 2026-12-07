import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  CornerUpLeft,
  GripVertical,
  Maximize,
  MoveDiagonal,
  MoveDiagonal2,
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
import { usePlayer } from "@/components/player/PlayerProvider";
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
import {
  type Box,
  type Corner,
  clampPoint,
  cornerForKey,
  cornerPoint,
  DEFAULT_RATIO,
  dragWidth,
  fitWidth,
  nearestCorner,
  popupArea,
  readCorner,
  readWidth,
  resizeDirection,
  resizeKeyDelta,
  type Size,
  saveCorner,
  saveWidth,
  videoRatio,
  widthBounds,
} from "@/lib/player-popup";
import { cn } from "@/lib/utils";

/** The Now playing page, where the player docks. */
const WATCH_PATH = "/watch";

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

function sizeOf(element: HTMLElement): Size {
  return { width: element.offsetWidth, height: element.offsetHeight };
}

/**
 * The shared player and its pop-up. The player renders through a portal into one container
 * element that is moved, never re-rendered elsewhere, between the page's slot and the pop-up, so
 * the `<video>` element and its hls.js instance survive navigation.
 */
export default function PlayerHost() {
  const controller = usePlayer();
  const { state, mode, close, popOut, dock, parkRef, returnFocusRef } = controller;
  const reportHeading = controller.setHeading;
  const current = state.current;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [container] = useState(() => {
    const element = document.createElement("div");
    element.className = "min-w-0";
    element.dataset.testid = "player-container";
    return element;
  });
  const frameRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLButtonElement>(null);
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(false);
  const [heading, setHeading] = useState<string | null>(null);
  const [corner, setCorner] = useState<Corner>(readCorner);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  /** The width the viewer chose; the shown width is this clamped to the window. */
  const widthRef = useRef<number>(0);
  if (widthRef.current === 0) widthRef.current = readWidth();
  const [ratio, setRatio] = useState(DEFAULT_RATIO);
  const [resizing, setResizing] = useState(false);
  const resizeRef = useRef<{ x: number; y: number; width: number } | null>(null);
  const focusHandleRef = useRef(false);
  /** Set by Expand: once docked, focus goes to the inline player's Pop out button. */
  const focusDockedRef = useRef(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState<string | null>(null);
  const hintId = useId();
  const resizeHintId = useId();
  const popup = mode === "popup";

  // The container lives in the slot when docked and in the pop-up otherwise.
  useLayoutEffect(() => {
    const target = mode === "inline" ? state.slot : bodyRef.current;
    if (target && container.parentNode !== target) moveInto(target, container);
  }, [mode, state.slot, container]);

  // Passive, not layout: React tears down layout effects when a Suspense boundary above hides
  // its content, and removing the container then would detach (and pause) the video. Passive
  // effect cleanups run only when the host really unmounts.
  useEffect(() => {
    parkRef.current = (from) => {
      const body = bodyRef.current;
      if (body && container.parentNode === from) moveInto(body, container);
    };
    return () => {
      parkRef.current = null;
      container.remove();
    };
  }, [parkRef, container]);

  /**
   * Sizes the pop-up (the chosen width, clamped so the whole pop-up fits the free area with its
   * video at `ratio`) and puts it in its corner, unless it is being dragged.
   */
  const place = useCallback(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const area = currentArea();
    const box = video?.parentElement;
    const shown = box && frame.contains(box) && box.offsetHeight > 0 ? box : null;
    // Everything but the video area: the header and any rows around the video.
    const chrome = shown ? frame.offsetHeight - shown.offsetHeight : 0;
    const width = fitWidth(widthRef.current, widthBounds(area, chrome, shown ? ratio : null));
    if (frame.style.width !== `${width}px`) frame.style.width = `${width}px`;
    if (dragRef.current) return;
    const point = cornerPoint(corner, sizeOf(frame), area);
    frame.style.left = `${point.left}px`;
    frame.style.top = `${point.top}px`;
  }, [corner, video, ratio]);

  useLayoutEffect(() => {
    if (!popup) return;
    place();
    window.addEventListener("resize", place);
    const frame = frameRef.current;
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(place) : null;
    if (frame) observer?.observe(frame);
    return () => {
      window.removeEventListener("resize", place);
      observer?.disconnect();
    };
  }, [popup, place]);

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

  useEffect(() => {
    if (!video) return;
    const sync = () => setMuted(video.muted);
    sync();
    video.addEventListener("volumechange", sync);
    return () => video.removeEventListener("volumechange", sync);
  }, [video]);

  if (!current) return null;
  const title = heading ?? current.title ?? current.selector;

  const focusMain = () => document.getElementById("main")?.focus();
  /** After Close or Stop: the control that started playback when it is still there, else main. */
  const returnFocus = () => {
    const target = returnFocusRef.current?.() ?? null;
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
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      left: rect.left,
      top: rect.top,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    const frame = frameRef.current;
    if (!drag || !frame) return;
    const point = clampPoint(
      { left: event.clientX - drag.x, top: event.clientY - drag.y },
      sizeOf(frame),
      currentArea(),
    );
    drag.left = point.left;
    drag.top = point.top;
    frame.style.left = `${point.left}px`;
    frame.style.top = `${point.top}px`;
  };
  const endDrag = () => {
    const drag = dragRef.current;
    const frame = frameRef.current;
    if (!drag || !frame) return;
    dragRef.current = null;
    setDragging(false);
    const next = nearestCorner(drag, sizeOf(frame), currentArea());
    saveCorner(next);
    if (next === corner) place();
    else setCorner(next);
  };
  const onHandleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const next = cornerForKey(corner, event.key);
    if (!next) return;
    event.preventDefault();
    saveCorner(next);
    setCorner(next);
  };

  const resize = (width: number) => {
    widthRef.current = width;
    place();
  };
  const onResizeDown = (event: PointerEvent<HTMLButtonElement>) => {
    const frame = frameRef.current;
    if (!frame || event.button !== 0) return;
    event.preventDefault();
    window.getSelection()?.removeAllRanges();
    event.currentTarget.focus();
    resizeRef.current = { x: event.clientX, y: event.clientY, width: frame.offsetWidth };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setResizing(true);
  };
  const onResizeMove = (event: PointerEvent<HTMLButtonElement>) => {
    const start = resizeRef.current;
    if (!start) return;
    resize(dragWidth(start.width, event.clientX - start.x, event.clientY - start.y, corner, ratio));
  };
  const endResize = () => {
    const frame = frameRef.current;
    if (!resizeRef.current || !frame) return;
    resizeRef.current = null;
    setResizing(false);
    // Remember what shows, not how far past a limit the pointer went.
    widthRef.current = frame.offsetWidth;
    saveWidth(widthRef.current);
  };
  const onResizeKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const frame = frameRef.current;
    const delta = resizeKeyDelta(corner, event.key, event.shiftKey);
    if (!frame || delta === null) return;
    event.preventDefault();
    resize(frame.offsetWidth + delta);
    widthRef.current = frame.offsetWidth;
    saveWidth(widthRef.current);
  };
  const direction = resizeDirection(corner);
  // The handle sits on the header's far side; its cursor points the way the pop-up grows.
  const resizeDown = (direction.side === "left") === corner.startsWith("bottom");
  const resizeHandle = (
    <button
      type="button"
      aria-label="Resize player"
      aria-describedby={resizeHintId}
      onPointerDown={onResizeDown}
      onPointerMove={onResizeMove}
      onPointerUp={endResize}
      onPointerCancel={endResize}
      onKeyDown={onResizeKeyDown}
      data-testid="player-popup-resize"
      className={cn(
        "flex size-8 shrink-0 touch-none items-center justify-center rounded-md text-muted-foreground outline-none select-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:size-11",
        resizeDown ? "cursor-nwse-resize" : "cursor-nesw-resize",
      )}
    >
      {resizeDown ? (
        <MoveDiagonal2 aria-hidden className="size-4" />
      ) : (
        <MoveDiagonal aria-hidden className="size-4" />
      )}
    </button>
  );

  const onFrameKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (!(event.target instanceof Node) || !frameRef.current?.contains(event.target)) return;
    event.preventDefault();
    focusMain();
  };

  const expand = () => {
    focusDockedRef.current = true;
    dock();
    if (!state.slot) void navigate({ to: WATCH_PATH });
  };
  const closePlayer = () => {
    // Focus moves first, while the player's controls are still there to leave from.
    returnFocus();
    close();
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
      await killStream(current.engine.id, current.network, current.selector);
    } catch (error) {
      setStopError(error instanceof Error ? error.message : "unknown error");
      setStopping(false);
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ["engine", current.engine.id] });
    setStopping(false);
    setConfirmStop(false);
    closePlayer();
  };

  return (
    <>
      {createPortal(
        <Player
          key={current.token}
          engine={current.engine}
          network={current.network}
          selector={current.selector}
          title={current.title}
          variant={popup ? "popup" : "inline"}
          onClose={closePlayer}
          onPopOut={() => {
            focusHandleRef.current = true;
            popOut();
          }}
          returnFocus={() => returnFocusRef.current?.() ?? null}
          onVideo={setVideo}
          onHeading={(text) => {
            setHeading(text);
            reportHeading(current.token, text);
          }}
        />,
        container,
      )}
      <section
        ref={frameRef}
        aria-label="Pop-up player"
        data-testid="player-popup"
        // Docked, the frame stays in the DOM as the place the player is parked while moving.
        hidden={!popup}
        onKeyDown={onFrameKeyDown}
        // The video area takes this ratio; the width is set by `place`.
        style={{ "--player-ratio": String(ratio) } as CSSProperties}
        className={cn(
          "fixed z-40 w-[min(22rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-2xl",
          popup ? "flex" : "hidden",
          !dragging && !resizing && "motion-safe:transition-[left,top] motion-safe:duration-200",
        )}
      >
        {/* On touch screens the buttons get 44 px targets on a row of their own. */}
        <div className="flex min-w-0 items-center gap-1 border-b p-1 pointer-coarse:flex-wrap pointer-coarse:justify-between">
          {direction.side === "left" ? resizeHandle : null}
          <button
            ref={handleRef}
            type="button"
            aria-label={`Move player: ${title}`}
            aria-describedby={hintId}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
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
                {current.engine.name}
              </span>
            </span>
          </button>
          <span id={hintId} className="sr-only">
            Drag, or use the arrow keys, to move the player to another corner.
          </span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8 pointer-coarse:size-11"
            aria-label="Expand player"
            title="Back to the Now playing page"
            onClick={expand}
          >
            <CornerUpLeft aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8 pointer-coarse:size-11"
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
            className="size-8 pointer-coarse:size-11"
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
            className="size-8 pointer-coarse:size-11 text-destructive hover:bg-destructive/15 hover:text-destructive"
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
            className="size-8 pointer-coarse:size-11"
            aria-label="Close player"
            title="Close: stop playing here"
            onClick={closePlayer}
          >
            <X aria-hidden />
          </Button>
          {direction.side === "right" ? resizeHandle : null}
          <span id={resizeHintId} className="sr-only">
            Drag, or use the arrow keys, to resize the player. It keeps the video's proportions.
          </span>
        </div>
        <div ref={bodyRef} className="min-w-0" />
      </section>
      <AlertDialog
        open={confirmStop}
        onOpenChange={(open) => (open || stopping ? undefined : setConfirmStop(false))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop {title}?</AlertDialogTitle>
            <AlertDialogDescription>
              This force-stops the stream on {current.engine.name} for every viewer, then closes the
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
