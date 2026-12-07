import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from "react";

import {
  initialPlayerState,
  type PlayerMode,
  type PlayerState,
  type PlayRequest,
  playerMode,
  playerReducer,
} from "@/lib/player-controller";
import { cn } from "@/lib/utils";

// The host carries the player and the pop-up: a separate chunk, loaded on the first Play.
const PlayerHost = lazy(() => import("@/components/player/PlayerHost"));

export interface PlayerController {
  state: PlayerState;
  mode: PlayerMode;
  /** Starts a stream (or keeps the same one). `returnFocus`: where focus goes when it closes. */
  play: (request: PlayRequest, options?: { returnFocus?: () => HTMLElement | null }) => void;
  /** Stops local playback; the engine keeps the stream. */
  close: () => void;
  popOut: () => void;
  dock: () => void;
  /** Internal: the player reports its heading for stream `token`. */
  setHeading: (token: number, heading: string) => void;
  /** Internal: the slot and the host coordinate where the player's DOM lives. */
  registerSlot: (element: HTMLElement) => void;
  unregisterSlot: (element: HTMLElement) => void;
  /** Set by the host: moves the player's DOM out of a slot that is about to unmount. */
  parkRef: { current: ((from: HTMLElement) => void) | null };
  returnFocusRef: { current: (() => HTMLElement | null) | null };
}

const PlayerContext = createContext<PlayerController | null>(null);

export function usePlayer(): PlayerController {
  const controller = useContext(PlayerContext);
  if (!controller) throw new Error("usePlayer outside PlayerProvider");
  return controller;
}

/**
 * Owns the shared player. Mounted once in the app shell, so playback survives navigation: pages
 * start streams through `usePlayer().play` and show a `PlayerSlot` where the player docks.
 */
export function PlayerProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(playerReducer, initialPlayerState);
  const parkRef = useRef<((from: HTMLElement) => void) | null>(null);
  const returnFocusRef = useRef<(() => HTMLElement | null) | null>(null);

  const play = useCallback<PlayerController["play"]>((request, options) => {
    returnFocusRef.current = options?.returnFocus ?? null;
    dispatch({ type: "play", request });
  }, []);
  const close = useCallback(() => dispatch({ type: "close" }), []);
  const popOut = useCallback(() => dispatch({ type: "popOut" }), []);
  const dock = useCallback(() => dispatch({ type: "dock" }), []);
  const setHeading = useCallback(
    (token: number, heading: string) => dispatch({ type: "heading", token, heading }),
    [],
  );
  const registerSlot = useCallback(
    (element: HTMLElement) => dispatch({ type: "slot", element }),
    [],
  );
  const unregisterSlot = useCallback((element: HTMLElement) => {
    // Synchronously, before React removes the slot: the video never leaves the document, so
    // the browser does not pause it.
    parkRef.current?.(element);
    dispatch({ type: "unslot", element });
  }, []);

  const mode = playerMode(state);
  const controller = useMemo<PlayerController>(
    () => ({
      state,
      mode,
      play,
      close,
      popOut,
      dock,
      setHeading,
      registerSlot,
      unregisterSlot,
      parkRef,
      returnFocusRef,
    }),
    [state, mode, play, close, popOut, dock, setHeading, registerSlot, unregisterSlot],
  );

  return (
    <PlayerContext.Provider value={controller}>
      {children}
      {state.current ? (
        <Suspense fallback={null}>
          <PlayerHost />
        </Suspense>
      ) : null}
    </PlayerContext.Provider>
  );
}

/**
 * Where a page shows the player inline. It renders an empty element: the shared player's DOM is
 * moved into it while it is mounted, and out of it (into the pop-up) before it unmounts.
 */
export function PlayerSlot({ className }: { className?: string }) {
  const { registerSlot, unregisterSlot } = usePlayer();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    registerSlot(element);
    return () => unregisterSlot(element);
  }, [registerSlot, unregisterSlot]);
  return <div ref={ref} data-testid="player-slot" className={cn("min-w-0", className)} />;
}
