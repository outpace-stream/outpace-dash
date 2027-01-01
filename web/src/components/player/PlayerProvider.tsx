import { useNavigate, useRouter } from "@tanstack/react-router";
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
  useState,
} from "react";

import { WATCH_PATH } from "@/lib/play/search";
import {
  findPlayer,
  initialPlayerState,
  type OpenTarget,
  type PlayerState,
  type PlayRequest,
  playerReducer,
  type ReturnFocus,
} from "@/lib/player-controller";
import { cn } from "@/lib/utils";

// The host carries the players and their pop-ups: a separate chunk, loaded on the first Play.
const PlayerHost = lazy(() => import("@/components/player/PlayerHost"));

export interface PlayOptions {
  /** Where focus goes when the player closes. */
  returnFocus?: ReturnFocus;
  /** Called once the stream opens, here or in a new tab; not when the viewer cancels. */
  onOpen?: () => void;
}

/** A stream waiting for the viewer to say where it opens. */
export interface PendingPlay extends PlayOptions {
  request: PlayRequest;
}

export interface PlayerController {
  state: PlayerState;
  /**
   * Plays a stream. With nothing else open (or when the stream is open already) it shows docked
   * on the Now playing page; otherwise the viewer chooses where it opens.
   */
  play: (request: PlayRequest, options?: PlayOptions) => void;
  /** The stream the viewer is being asked about. */
  pending: PendingPlay | null;
  /** Answers the question: opens the pending stream at `target`, or drops it (null). */
  settle: (target: OpenTarget | "tab" | null) => void;
  /** Stops local playback of window `id`; the engine keeps the stream. */
  close: (id: number) => void;
  popOut: (id: number) => void;
  /** Docks window `id`, or the front one when none is docked. */
  dock: (id?: number) => void;
  /** Brings window `id` in front of the others. */
  raise: (id: number) => void;
  /** Internal: a player reports its heading for stream `token`. */
  setHeading: (token: number, heading: string) => void;
  /** Internal: the slot and the windows coordinate where a player's DOM lives. */
  registerSlot: (element: HTMLElement) => void;
  unregisterSlot: (element: HTMLElement) => void;
  /** Filled by the windows: each moves its player's DOM out of a slot about to unmount. */
  parkers: Set<(from: HTMLElement) => void>;
}

const PlayerContext = createContext<PlayerController | null>(null);

export function usePlayer(): PlayerController {
  const controller = useContext(PlayerContext);
  if (!controller) throw new Error("usePlayer outside PlayerProvider");
  return controller;
}

/** The address that opens a stream on its own, for a new browser tab. */
export function useWatchHref(): (request: PlayRequest) => string {
  const router = useRouter();
  return useCallback(
    ({ engine, network, selector }) =>
      router.buildLocation({
        to: WATCH_PATH,
        search: { engine: engine.id, network, id: selector },
      }).href,
    [router],
  );
}

/**
 * Owns the players. Mounted once in the app shell, so playback survives navigation: pages start
 * streams through `usePlayer().play`, and the Now playing page has the `PlayerSlot` one docks in.
 */
export function PlayerProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(playerReducer, initialPlayerState);
  const [pending, setPending] = useState<PendingPlay | null>(null);
  const [parkers] = useState(() => new Set<(from: HTMLElement) => void>());
  const router = useRouter();
  const navigate = useNavigate();
  const stateRef = useRef(state);
  stateRef.current = state;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  const play = useCallback<PlayerController["play"]>(
    (request, options = {}) => {
      const { players } = stateRef.current;
      if (players.length > 0 && !findPlayer(stateRef.current, request)) {
        setPending({ request, ...options });
        return;
      }
      dispatch({ type: "open", request, target: "docked", returnFocus: options.returnFocus });
      options.onOpen?.();
      // Already there when a link opened the stream: another entry would put the link in Back.
      if (router.state.location.pathname !== WATCH_PATH) {
        void navigate({ to: WATCH_PATH, search: { engine: request.engine.id } });
      }
    },
    [router, navigate],
  );
  const settle = useCallback<PlayerController["settle"]>((target) => {
    const waiting = pendingRef.current;
    setPending(null);
    if (!waiting || target === null) return;
    if (target !== "tab") {
      dispatch({
        type: "open",
        request: waiting.request,
        target,
        returnFocus: waiting.returnFocus,
      });
    }
    waiting.onOpen?.();
  }, []);
  const close = useCallback((id: number) => dispatch({ type: "close", id }), []);
  const popOut = useCallback((id: number) => dispatch({ type: "popOut", id }), []);
  const dock = useCallback((id?: number) => dispatch({ type: "dock", id }), []);
  const raise = useCallback((id: number) => dispatch({ type: "raise", id }), []);
  const setHeading = useCallback(
    (token: number, heading: string) => dispatch({ type: "heading", token, heading }),
    [],
  );
  const registerSlot = useCallback(
    (element: HTMLElement) => dispatch({ type: "slot", element }),
    [],
  );
  const unregisterSlot = useCallback(
    (element: HTMLElement) => {
      // Synchronously, before React removes the slot: the video never leaves the document, so
      // the browser does not pause it.
      for (const park of parkers) park(element);
      dispatch({ type: "unslot", element });
    },
    [parkers],
  );

  const controller = useMemo<PlayerController>(
    () => ({
      state,
      play,
      pending,
      settle,
      close,
      popOut,
      dock,
      raise,
      setHeading,
      registerSlot,
      unregisterSlot,
      parkers,
    }),
    [
      state,
      play,
      pending,
      settle,
      close,
      popOut,
      dock,
      raise,
      setHeading,
      registerSlot,
      unregisterSlot,
      parkers,
    ],
  );

  return (
    <PlayerContext.Provider value={controller}>
      {children}
      {state.players.length > 0 || pending ? (
        <Suspense fallback={null}>
          <PlayerHost />
        </Suspense>
      ) : null}
    </PlayerContext.Provider>
  );
}

/**
 * Where a page shows the docked player. It renders an empty element: the player's DOM is moved
 * into it while it is mounted, and out of it (into its pop-up) before it unmounts.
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
