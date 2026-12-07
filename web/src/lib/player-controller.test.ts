import { afterEach, describe, expect, it } from "vitest";

import {
  initialPlayerState,
  type PlayerAction,
  type PlayerState,
  type PlayRequest,
  playerMode,
  playerReducer,
} from "@/lib/player-controller";
import {
  CORNER_KEY,
  clampPoint,
  cornerForKey,
  cornerPoint,
  nearestCorner,
  popupArea,
  readCorner,
  saveCorner,
} from "@/lib/player-popup";
import { engine } from "@/test/player";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "cid:0123456789abcdef0123456789abcdef01234567";
const request: PlayRequest = { engine: engine({ id: "home" }), network: "ace", selector: ID };
const other: PlayRequest = { ...request, selector: `ih:${ID.slice(4)}` };

function run(...actions: PlayerAction[]): PlayerState {
  return actions.reduce(playerReducer, initialPlayerState);
}

describe("player controller state", () => {
  it("has no player until a stream plays", () => {
    expect(playerMode(initialPlayerState)).toBe("none");
  });

  it("floats in the pop-up without a slot and docks into one", () => {
    const slot = document.createElement("div");
    expect(playerMode(run({ type: "play", request }))).toBe("popup");
    expect(playerMode(run({ type: "play", request }, { type: "slot", element: slot }))).toBe(
      "inline",
    );
  });

  it("moves to the pop-up when the page's slot unmounts (navigation)", () => {
    const slot = document.createElement("div");
    const docked = run({ type: "slot", element: slot }, { type: "play", request });
    const left = playerReducer(docked, { type: "unslot", element: slot });
    expect(playerMode(left)).toBe("popup");
    expect(left.current?.token).toBe(docked.current?.token);
    // A slot alone docks it (the shell pops it out when the viewer leaves the Now playing page).
    expect(playerMode(playerReducer(left, { type: "slot", element: slot }))).toBe("inline");
  });

  it("ignores an unslot from a slot that is no longer registered", () => {
    const first = document.createElement("div");
    const second = document.createElement("div");
    const state = run(
      { type: "play", request },
      { type: "slot", element: first },
      { type: "slot", element: second },
      { type: "unslot", element: first },
    );
    expect(state.slot).toBe(second);
  });

  it("stays popped out across the slot unmounting and remounting until docked or played", () => {
    const slot = document.createElement("div");
    const popped = run(
      { type: "play", request },
      { type: "slot", element: slot },
      { type: "popOut" },
    );
    expect(playerMode(popped)).toBe("popup");
    expect(playerMode(playerReducer(popped, { type: "dock" }))).toBe("inline");
    const back = run(
      { type: "play", request },
      { type: "slot", element: slot },
      { type: "popOut" },
      { type: "unslot", element: slot },
      { type: "slot", element: slot },
    );
    expect(playerMode(back)).toBe("popup");
    expect(playerMode(playerReducer(back, { type: "dock" }))).toBe("inline");
    expect(playerMode(playerReducer(back, { type: "play", request }))).toBe("inline");
    expect(playerReducer(back, { type: "play", request }).current?.token).toBe(back.current?.token);
  });

  it("keeps the same stream and replaces another one", () => {
    const first = run({ type: "play", request });
    const again = playerReducer(first, { type: "play", request: { ...request, title: "x" } });
    expect(again.current?.token).toBe(first.current?.token);
    const replaced = playerReducer(first, { type: "play", request: other });
    expect(replaced.current?.selector).toBe(other.selector);
    expect(replaced.current?.token).not.toBe(first.current?.token);
  });

  it("closes", () => {
    const state = run({ type: "play", request }, { type: "popOut" }, { type: "close" });
    expect(state.current).toBeNull();
    expect(state.poppedOut).toBe(false);
    expect(playerMode(state)).toBe("none");
  });
});

describe("pop-up placement", () => {
  const size = { width: 300, height: 200 };
  const desktop = popupArea({ width: 1280, height: 800 }, { topBarBottom: null, tabBarTop: null });
  const phone = popupArea({ width: 360, height: 760 }, { topBarBottom: 52, tabBarTop: 688 });

  afterEach(() => window.sessionStorage.clear());

  it("keeps clear of the phone bars", () => {
    expect(phone).toEqual({ left: 12, top: 64, right: 348, bottom: 676 });
    expect(cornerPoint("bottom-right", size, phone)).toEqual({ left: 48, top: 476 });
    expect(cornerPoint("top-left", size, phone)).toEqual({ left: 12, top: 64 });
    expect(cornerPoint("bottom-left", size, desktop)).toEqual({ left: 12, top: 588 });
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

  it("snaps to the nearest corner", () => {
    expect(nearestCorner({ left: 100, top: 100 }, size, desktop)).toBe("top-left");
    expect(nearestCorner({ left: 900, top: 100 }, size, desktop)).toBe("top-right");
    expect(nearestCorner({ left: 100, top: 500 }, size, desktop)).toBe("bottom-left");
    expect(nearestCorner({ left: 40, top: 470 }, size, phone)).toBe("bottom-right");
  });

  it("moves between corners with arrow keys", () => {
    expect(cornerForKey("bottom-right", "ArrowUp")).toBe("top-right");
    expect(cornerForKey("bottom-right", "ArrowLeft")).toBe("bottom-left");
    expect(cornerForKey("top-left", "ArrowDown")).toBe("bottom-left");
    expect(cornerForKey("top-left", "ArrowRight")).toBe("top-right");
    expect(cornerForKey("top-left", "Enter")).toBeNull();
  });

  it("remembers the corner for the session", () => {
    expect(readCorner()).toBe("bottom-right");
    saveCorner("top-left");
    expect(readCorner()).toBe("top-left");
    window.sessionStorage.setItem(CORNER_KEY, "middle");
    expect(readCorner()).toBe("bottom-right");
  });
});
