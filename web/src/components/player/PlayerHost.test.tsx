import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CORNER_KEY } from "@/lib/player-popup";
import { FakeHls } from "@/test/fake-hls";
import { renderApp, stubApi } from "@/test/render";

vi.mock("hls.js", async () => ({ default: (await import("@/test/fake-hls")).FakeHls }));

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "0123456789abcdef0123456789abcdef01234567";
const MANIFEST = `/e/home/streams/ace/cid:${ID}.m3u8`;

beforeEach(() => {
  FakeHls.instances = [];
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal(
    "MediaSource",
    Object.assign(() => {}, { isTypeSupported: () => true }),
  );
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Opens the Play page and plays the placeholder stream inline. */
async function playInline() {
  const fetchMock = stubApi();
  const app = renderApp("/play?engine=home");
  const input = await screen.findByRole("textbox", { name: "Stream" });
  fireEvent.change(input, { target: { value: ID } });
  fireEvent.click(
    within(screen.getByRole("form", { name: "Play a stream" })).getByRole("button", {
      name: "Watch in browser",
    }),
  );
  await waitFor(() => expect(FakeHls.instances).toHaveLength(1));
  const hls = FakeHls.instances[0] as FakeHls;
  expect(hls.source).toBe(MANIFEST);
  const slot = screen.getByTestId("player-slot");
  const video = slot.querySelector("video");
  if (!video) throw new Error("no video in the slot");
  return { ...app, fetchMock, hls, video };
}

async function navigate(router: ReturnType<typeof renderApp>["router"], to: string) {
  await act(async () => {
    await router.navigate({ to });
  });
}

function popup() {
  return screen.getByRole("region", { name: "Pop-up player" });
}

describe("shared player", () => {
  it("moves to the pop-up on navigation with the same video and hls.js instance", async () => {
    const { router, hls, video } = await playInline();
    expect(screen.queryByRole("region", { name: "Pop-up player" })).toBeNull();

    // React removes the Play page's DOM on navigation; the video must be moved out first, so
    // it never leaves the document (a detached video is paused by the browser).
    const removeChild = Node.prototype.removeChild;
    const detached: Node[] = [];
    vi.spyOn(Node.prototype, "removeChild").mockImplementation(function <T extends Node>(
      this: Node,
      child: T,
    ): T {
      if (child.contains(video)) detached.push(child);
      return removeChild.call(this, child) as T;
    });
    await navigate(router, "/broadcasts");
    await screen.findByRole("heading", { name: "Broadcasts" });
    expect(detached).toEqual([]);
    expect(popup()).toContainElement(video);
    expect(video.isConnected).toBe(true);
    expect(FakeHls.instances).toHaveLength(1);
    expect(hls.destroyed).toBe(false);
    expect(within(popup()).getByText("Home server")).toBeInTheDocument();
    expect(within(popup()).getByRole("button", { name: /^Move player:/ })).toBeInTheDocument();

    // Back on the Play page through the navigation it stays in the pop-up (no surprise jump into
    // the phone's full-screen player), still the same instance.
    await navigate(router, "/play");
    await screen.findByRole("textbox", { name: "Stream" });
    expect(popup()).toContainElement(video);
    // The Play tab shows; the stream's tab (and its slot) waits until it is chosen.
    expect(screen.queryByTestId("player-slot")).toBeNull();
    expect(FakeHls.instances).toHaveLength(1);
  });

  it("docks again when a /play?id= link opens the stream", async () => {
    const { router, video } = await playInline();
    await navigate(router, "/streams");
    expect(popup()).toContainElement(video);
    await act(async () => {
      await router.navigate({
        to: "/play",
        search: { engine: "home", network: "ace", id: `cid:${ID}` } as never,
      });
    });
    await waitFor(() => expect(screen.getByTestId("player-slot")).toContainElement(video));
    expect(screen.queryByRole("region", { name: "Pop-up player" })).toBeNull();
    expect(FakeHls.instances).toHaveLength(1);
  });

  it("docks again when playback starts from the Play page", async () => {
    const { router, video } = await playInline();
    await navigate(router, "/broadcasts");
    await navigate(router, "/play");
    const input = await screen.findByRole("textbox", { name: "Stream" });
    expect(popup()).toContainElement(video);
    fireEvent.change(input, { target: { value: ID } });
    fireEvent.click(
      within(screen.getByRole("form", { name: "Play a stream" })).getByRole("button", {
        name: "Watch in browser",
      }),
    );
    await waitFor(() => expect(screen.getByTestId("player-slot")).toContainElement(video));
    expect(FakeHls.instances).toHaveLength(1);
  });

  it("expands from the pop-up back to the Play page", async () => {
    const { router, video } = await playInline();
    await navigate(router, "/streams");
    fireEvent.click(within(popup()).getByRole("button", { name: "Expand player" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/play"));
    await waitFor(() => expect(screen.getByTestId("player-slot")).toContainElement(video));
    expect(FakeHls.instances).toHaveLength(1);
    // Focus lands on the docked player, not on the page body.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pop out player" })),
    );
  });

  it("pops out on the Play page and docks back, moving focus along", async () => {
    const { video } = await playInline();
    fireEvent.click(screen.getByRole("button", { name: "Pop out player" }));
    expect(popup()).toContainElement(video);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(popup()).getByRole("button", { name: /^Move player:/ }),
      ),
    );
    fireEvent.click(within(popup()).getByRole("button", { name: "Expand player" }));
    expect(screen.getByTestId("player-slot")).toContainElement(video);
    expect(FakeHls.instances).toHaveLength(1);
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pop out player" })),
    );
  });

  it("closing the docked player returns focus to the stream input", async () => {
    const { hls } = await playInline();
    fireEvent.click(screen.getByRole("button", { name: "Close player" }));
    await waitFor(() => expect(hls.destroyed).toBe(true));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Stream" }));
  });

  it("closing the pop-up on another page moves focus to the main content", async () => {
    const { router, hls } = await playInline();
    await navigate(router, "/broadcasts");
    fireEvent.click(within(popup()).getByRole("button", { name: "Close player" }));
    await waitFor(() => expect(hls.destroyed).toBe(true));
    expect(document.activeElement).toBe(document.getElementById("main"));
  });

  it("Close tears down hls.js without stopping the stream on the engine", async () => {
    const { router, hls, fetchMock } = await playInline();
    await navigate(router, "/broadcasts");
    fireEvent.click(within(popup()).getByRole("button", { name: "Close player" }));
    await waitFor(() => expect(hls.destroyed).toBe(true));
    expect(screen.queryByRole("region", { name: "Pop-up player" })).toBeNull();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });

  it("Stop stream asks first, then kills the stream on its engine and closes", async () => {
    const { router, hls, fetchMock } = await playInline();
    await navigate(router, "/broadcasts");
    fireEvent.click(within(popup()).getByRole("button", { name: "Stop stream" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);

    fireEvent.click(within(dialog).getByRole("button", { name: "Stop stream" }));
    await waitFor(() => expect(hls.destroyed).toBe(true));
    const deletes = fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes.map(([url]) => url)).toEqual([`/e/home/streams/ace/cid%3A${ID}`]);
    expect(screen.queryByRole("region", { name: "Pop-up player" })).toBeNull();
    // The stream input is gone with the Play page: focus goes to the main content.
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById("main")));
  });

  it("moves between corners with the keyboard and remembers it", async () => {
    const { router } = await playInline();
    await navigate(router, "/broadcasts");
    const handle = within(popup()).getByRole("button", { name: /^Move player:/ });
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(window.sessionStorage.getItem(CORNER_KEY)).toBe("top-right");
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(window.sessionStorage.getItem(CORNER_KEY)).toBe("top-left");
    // Escape leaves the pop-up for the page content.
    handle.focus();
    fireEvent.keyDown(handle, { key: "Escape" });
    expect(document.activeElement).toBe(document.getElementById("main"));
  });

  it("plays one stream at a time", async () => {
    const { hls } = await playInline();
    const input = screen.getByRole("textbox", { name: "Stream" });
    fireEvent.change(input, { target: { value: `ih:${ID}` } });
    fireEvent.click(
      within(screen.getByRole("form", { name: "Play a stream" })).getByRole("button", {
        name: "Watch in browser",
      }),
    );
    await waitFor(() => expect(FakeHls.instances).toHaveLength(2));
    expect(hls.destroyed).toBe(true);
    expect(screen.getAllByTestId("player")).toHaveLength(1);
  });
});
