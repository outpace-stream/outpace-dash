import { describe, expect, it } from "vitest";

import {
  initialPlayerState,
  isInline,
  type OpenPlayer,
  type OpenTarget,
  type PlayerAction,
  type PlayerState,
  type PlayRequest,
  playerReducer,
} from "@/lib/player-controller";
import { engine } from "@/test/player";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "cid:0123456789abcdef0123456789abcdef01234567";
const first: PlayRequest = { engine: engine({ id: "home" }), network: "ace", selector: ID };
const second: PlayRequest = { ...first, selector: `ih:${ID.slice(4)}` };
const third: PlayRequest = { ...first, network: "tvbus" };
const slot = document.createElement("div");

const open = (request: PlayRequest, target: OpenTarget = "docked"): PlayerAction => ({
  type: "open",
  request,
  target,
});

function run(...actions: PlayerAction[]): PlayerState {
  return actions.reduce(playerReducer, initialPlayerState);
}

function at(state: PlayerState, index: number): OpenPlayer {
  const player = state.players[index];
  if (!player) throw new Error(`no player ${index}`);
  return player;
}

describe("player controller state", () => {
  it("floats without a slot, docks into one and floats again when it goes", () => {
    const opened = run(open(first));
    const player = at(opened, 0);
    expect(isInline(opened, player.id)).toBe(false);
    const docked = playerReducer(opened, { type: "slot", element: slot });
    expect(isInline(docked, player.id)).toBe(true);
    const left = playerReducer(docked, { type: "unslot", element: slot });
    expect(isInline(left, player.id)).toBe(false);
    expect(at(left, 0).token).toBe(player.token);
  });

  it("ignores an unslot from a slot that is no longer registered", () => {
    const old = document.createElement("div");
    const state = run(
      { type: "slot", element: old },
      { type: "slot", element: slot },
      { type: "unslot", element: old },
    );
    expect(state.slot).toBe(slot);
  });

  it("keeps any number of streams open, at most one docked", () => {
    const state = run(
      { type: "slot", element: slot },
      open(first),
      open(second, "popup"),
      open(third, "popup"),
    );
    expect(state.players.map((player) => player.selector)).toEqual([ID, second.selector, ID]);
    expect(state.players.map((player) => isInline(state, player.id))).toEqual([true, false, false]);
    // Docking another one sends the first to its pop-up.
    const swapped = playerReducer(state, { type: "dock", id: at(state, 1).id });
    expect(swapped.players.map((player) => isInline(swapped, player.id))).toEqual([
      false,
      true,
      false,
    ]);
    expect(swapped.players).toBe(state.players);
  });

  it("keeps the player of a stream that is open already", () => {
    const state = run(open(first), open(second, "popup"));
    const again = playerReducer(state, open({ ...second, title: "x" }));
    expect(again.players).toHaveLength(2);
    expect(at(again, 1)).toMatchObject({ token: at(state, 1).token, title: "x" });
    expect(again.docked).toBe(at(state, 1).id);
  });

  it("replaces a stream in its own window", () => {
    const state = run(open(first), open(second, "popup"));
    const { id, token } = at(state, 1);
    const replaced = playerReducer(state, open(third, { replace: id }));
    expect(replaced.players).toHaveLength(2);
    expect(at(replaced, 1)).toMatchObject({ id, network: "tvbus", heading: null });
    expect(at(replaced, 1).token).not.toBe(token);
    expect(replaced.docked).toBe(state.docked);
    expect(replaced.stack.at(-1)).toBe(id);
  });

  it("stays popped out until docked; an unnamed dock takes the front player", () => {
    const state = run({ type: "slot", element: slot }, open(first), open(second, "popup"));
    const a = at(state, 0);
    const b = at(state, 1);
    const popped = playerReducer(state, { type: "popOut", id: a.id });
    expect(popped.docked).toBeNull();
    expect(popped.stack).toEqual([b.id, a.id]);
    const raised = playerReducer(popped, { type: "raise", id: b.id });
    expect(playerReducer(raised, { type: "dock" }).docked).toBe(b.id);
    // With a docked player it changes nothing.
    expect(playerReducer(state, { type: "dock" })).toBe(state);
    expect(playerReducer(raised, { type: "raise", id: b.id })).toBe(raised);
  });

  it("closes one player and leaves the others", () => {
    const state = run(open(first), open(second, "popup"));
    const a = at(state, 0);
    const b = at(state, 1);
    const closed = playerReducer(state, { type: "close", id: a.id });
    expect(closed.players).toEqual([b]);
    expect(closed.stack).toEqual([b.id]);
    expect(closed.docked).toBeNull();
  });

  it("keeps each player's own heading", () => {
    const state = run(open(first), open(second, "popup"));
    const named = playerReducer(state, {
      type: "heading",
      token: at(state, 1).token,
      heading: "Synthetic",
    });
    expect(named.players.map((player) => player.heading)).toEqual([null, "Synthetic"]);
  });
});
