import type { Engine } from "@/lib/engines";

/**
 * State of the shared player: one stream at a time, owned by the app shell. A page that wants
 * the player inline registers a slot; with no slot (or after Pop out) the player floats in a
 * pop-up. The player itself, its `<video>` and hls.js, survive every change of mode.
 */
export interface PlayRequest {
  engine: Engine;
  network: string;
  selector: string;
  /** Shown in the player's header; the stream's status title replaces it when known. */
  title?: string;
}

export interface CurrentStream extends PlayRequest {
  /** Changes only when a different stream starts: the player is keyed on it. */
  token: number;
}

export interface PlayerState {
  current: CurrentStream | null;
  /** The mounted inline slot, if a page shows one. */
  slot: HTMLElement | null;
  /**
   * The player stays in the pop-up even where a slot is mounted: after Pop out, and after leaving
   * the Play page, so coming back to it does not re-open the (phone full-screen) inline player.
   * Expand and starting playback dock it again.
   */
  poppedOut: boolean;
  nextToken: number;
  /** The player's heading for the current stream (its status title once known), for the stream tab. */
  heading: string | null;
}

export type PlayerAction =
  | { type: "play"; request: PlayRequest }
  | { type: "close" }
  | { type: "slot"; element: HTMLElement }
  | { type: "unslot"; element: HTMLElement }
  | { type: "popOut" }
  | { type: "dock" }
  | { type: "heading"; token: number; heading: string };

export type PlayerMode = "none" | "inline" | "popup";

export const initialPlayerState: PlayerState = {
  current: null,
  slot: null,
  poppedOut: false,
  nextToken: 1,
  heading: null,
};

export function sameStream(a: PlayRequest, b: PlayRequest): boolean {
  return a.engine.id === b.engine.id && a.network === b.network && a.selector === b.selector;
}

export function playerReducer(state: PlayerState, action: PlayerAction): PlayerState {
  switch (action.type) {
    case "play": {
      const { current } = state;
      // Playing the stream already on screen keeps it (no reload); another one replaces it.
      if (current && sameStream(current, action.request)) {
        return {
          ...state,
          current: { ...current, ...action.request, token: current.token },
          poppedOut: false,
        };
      }
      return {
        ...state,
        current: { ...action.request, token: state.nextToken },
        nextToken: state.nextToken + 1,
        poppedOut: false,
        heading: null,
      };
    }
    case "close":
      return { ...state, current: null, poppedOut: false, heading: null };
    case "slot":
      return state.slot === action.element ? state : { ...state, slot: action.element };
    case "unslot":
      return state.slot === action.element ? { ...state, slot: null } : state;
    case "popOut":
      return state.current ? { ...state, poppedOut: true } : state;
    case "dock":
      return { ...state, poppedOut: false };
    case "heading":
      return state.current?.token === action.token && state.heading !== action.heading
        ? { ...state, heading: action.heading }
        : state;
  }
}

export function playerMode(state: PlayerState): PlayerMode {
  if (!state.current) return "none";
  return state.slot && !state.poppedOut ? "inline" : "popup";
}
