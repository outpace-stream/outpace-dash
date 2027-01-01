import type { Engine } from "@/lib/engines";

/**
 * State of the shared players, owned by the app shell: any number of open streams, each in its
 * own window. At most one is docked, shown inline in the slot a page registers (the Now playing
 * page); the others, and the docked one while no page shows a slot, float as pop-ups. A player,
 * its `<video>` and hls.js, survive every change of mode.
 */
export interface PlayRequest {
  engine: Engine;
  network: string;
  selector: string;
  /** Shown in the player's header; the stream's status title replaces it when known. */
  title?: string;
}

/** Where focus goes when a player closes. */
export type ReturnFocus = () => HTMLElement | null;

export interface OpenPlayer extends PlayRequest {
  /** The window. Replacing its stream keeps it, with its place and size. */
  id: number;
  /** Changes when a different stream starts in the window: the player is keyed on it. */
  token: number;
  /** The player's heading for the stream (its status title once known). */
  heading: string | null;
  returnFocus: ReturnFocus | null;
}

export interface PlayerState {
  /** Open streams, oldest first. */
  players: OpenPlayer[];
  /** Window ids, back to front. */
  stack: number[];
  /**
   * The window that shows in the slot while a page mounts one. It stays set while the viewer is on
   * another page (the player floats there), and is null after Pop out.
   */
  docked: number | null;
  /** The mounted inline slot, if a page shows one. */
  slot: HTMLElement | null;
  /** The next window id and stream token. */
  next: number;
}

/** What opening a stream does: start docked, take over window `replace`, or add a pop-up. */
export type OpenTarget = "docked" | "popup" | { replace: number };

export type PlayerAction =
  | {
      type: "open";
      request: PlayRequest;
      target: OpenTarget;
      returnFocus?: ReturnFocus | null;
    }
  | { type: "close"; id: number }
  | { type: "slot"; element: HTMLElement }
  | { type: "unslot"; element: HTMLElement }
  | { type: "popOut"; id: number }
  /** Docks window `id`; without one, the front window when none is docked. */
  | { type: "dock"; id?: number }
  | { type: "raise"; id: number }
  | { type: "heading"; token: number; heading: string };

export const initialPlayerState: PlayerState = {
  players: [],
  stack: [],
  docked: null,
  slot: null,
  next: 1,
};

export function sameStream(a: PlayRequest, b: PlayRequest): boolean {
  return a.engine.id === b.engine.id && a.network === b.network && a.selector === b.selector;
}

/** The open player of a stream, if it has one. */
export function findPlayer(state: PlayerState, request: PlayRequest): OpenPlayer | null {
  return state.players.find((player) => sameStream(player, request)) ?? null;
}

function toFront(stack: number[], id: number): number[] {
  return stack.at(-1) === id ? stack : [...stack.filter((item) => item !== id), id];
}

export function playerReducer(state: PlayerState, action: PlayerAction): PlayerState {
  switch (action.type) {
    case "open": {
      const { request, target } = action;
      const returnFocus = action.returnFocus ?? null;
      const open = findPlayer(state, request);
      if (open) {
        // A stream already open keeps its player (no reload).
        return {
          ...state,
          players: state.players.map((player) =>
            player === open ? { ...player, ...request, returnFocus } : player,
          ),
          stack: toFront(state.stack, open.id),
          docked: target === "docked" ? open.id : state.docked,
        };
      }
      const replaced =
        typeof target === "object"
          ? state.players.find((player) => player.id === target.replace)
          : undefined;
      const token = state.next;
      const player: OpenPlayer = {
        ...request,
        id: replaced?.id ?? token,
        token,
        heading: null,
        returnFocus,
      };
      return {
        ...state,
        players: replaced
          ? state.players.map((item) => (item === replaced ? player : item))
          : [...state.players, player],
        stack: toFront(state.stack, player.id),
        docked: target === "docked" ? player.id : state.docked,
        next: token + 1,
      };
    }
    case "close":
      return {
        ...state,
        players: state.players.filter((player) => player.id !== action.id),
        stack: state.stack.filter((id) => id !== action.id),
        docked: state.docked === action.id ? null : state.docked,
      };
    case "slot":
      return state.slot === action.element ? state : { ...state, slot: action.element };
    case "unslot":
      return state.slot === action.element ? { ...state, slot: null } : state;
    case "popOut":
      return {
        ...state,
        docked: state.docked === action.id ? null : state.docked,
        stack: toFront(state.stack, action.id),
      };
    case "dock": {
      const id = action.id ?? state.docked ?? state.stack.at(-1) ?? null;
      return id === state.docked ? state : { ...state, docked: id };
    }
    case "raise": {
      const stack = toFront(state.stack, action.id);
      return stack === state.stack ? state : { ...state, stack };
    }
    case "heading": {
      const target = state.players.find((player) => player.token === action.token);
      if (!target || target.heading === action.heading) return state;
      return {
        ...state,
        players: state.players.map((player) =>
          player === target ? { ...player, heading: action.heading } : player,
        ),
      };
    }
  }
}

/** Whether window `id` shows in the page rather than as a pop-up. */
export function isInline(state: PlayerState, id: number): boolean {
  return state.slot !== null && state.docked === id;
}
