import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ANCHOR_KEY } from "@/lib/player-popup";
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

/** Opens the Play page and plays the placeholder stream, docked on the Now playing page. */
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
  await waitFor(() => expect(app.router.state.location.pathname).toBe("/watch"));
  await screen.findByTestId("player-slot");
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
  return screen.getByRole("region", { name: /^Pop-up player/ });
}

describe("shared player", () => {
  it("moves to the pop-up on navigation with the same video and hls.js instance", async () => {
    const { router, hls, video } = await playInline();
    expect(screen.queryByRole("region", { name: /^Pop-up player/ })).toBeNull();

    // React removes the Now playing page's DOM on navigation; the video must be moved out first, so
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

    // Play has no slot: the player stays in the pop-up there, still the same instance.
    await navigate(router, "/play");
    await screen.findByRole("textbox", { name: "Stream" });
    expect(popup()).toContainElement(video);
    expect(screen.queryByTestId("player-slot")).toBeNull();

    // Back on the Now playing page it docks again.
    await navigate(router, "/watch");
    await waitFor(() => expect(screen.getByTestId("player-slot")).toContainElement(video));
    expect(screen.queryByRole("region", { name: /^Pop-up player/ })).toBeNull();
    expect(FakeHls.instances).toHaveLength(1);
  });

  it("docks again when a /watch?id= link opens the stream", async () => {
    const { router, video } = await playInline();
    await navigate(router, "/overview");
    expect(popup()).toContainElement(video);
    await act(async () => {
      await router.navigate({
        to: "/watch",
        search: { engine: "home", network: "ace", id: `cid:${ID}` } as never,
      });
    });
    await waitFor(() => expect(screen.getByTestId("player-slot")).toContainElement(video));
    expect(screen.queryByRole("region", { name: /^Pop-up player/ })).toBeNull();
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

  it("expands from the pop-up back to the Now playing page", async () => {
    const { router, video } = await playInline();
    await navigate(router, "/overview");
    fireEvent.click(within(popup()).getByRole("button", { name: "Expand player" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/watch"));
    await waitFor(() => expect(screen.getByTestId("player-slot")).toContainElement(video));
    expect(FakeHls.instances).toHaveLength(1);
    // Focus lands on the docked player, not on the page body.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Pop out player" })),
    );
  });

  it("pops out on the Now playing page and docks back, moving focus along", async () => {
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

  it("Stop on the docked player goes back to Play with focus on the stream input", async () => {
    const { router, hls, fetchMock } = await playInline();
    const stop = screen.getByRole("button", { name: "Stop playback" });
    expect(stop).toHaveTextContent("Stop");
    fireEvent.click(stop);
    await waitFor(() => expect(hls.destroyed).toBe(true));
    // Stop only stops playing here: the engine keeps the stream for other viewers.
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
    await waitFor(() => expect(router.state.location.pathname).toBe("/play"));
    expect(router.state.location.search).toEqual({ engine: "home" });
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Stream" })),
    );
  });

  it("shows the playing stream in the sidebar while the player is open", async () => {
    const { router, video } = await playInline();
    const sidebar = screen.getByRole("navigation", { name: "Now playing" });
    const entry = within(sidebar).getByRole("link", { name: /Now playing/ });
    expect(entry).toHaveAttribute("aria-current", "page");
    // The status title replaces the id once the engine knows it.
    await waitFor(() => expect(entry).toHaveAttribute("title", `Synthetic channel A (cid:${ID})`));
    expect(entry).toHaveTextContent("Synthetic channel A");

    await navigate(router, "/broadcasts");
    expect(entry).not.toHaveAttribute("aria-current");
    fireEvent.click(entry);
    await waitFor(() => expect(router.state.location.pathname).toBe("/watch"));
    expect(router.state.location.search).toEqual({ engine: "home" });
    await waitFor(() => expect(screen.getByTestId("player-slot")).toContainElement(video));

    fireEvent.click(screen.getByRole("button", { name: "Stop playback" }));
    await waitFor(() =>
      expect(screen.queryByRole("navigation", { name: "Now playing" })).toBeNull(),
    );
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
    expect(screen.queryByRole("region", { name: /^Pop-up player/ })).toBeNull();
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
    expect(screen.queryByRole("region", { name: /^Pop-up player/ })).toBeNull();
    // The stream input is gone with the Play page: focus goes to the main content.
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById("main")));
  });

  it("moves with the keyboard and remembers the place", async () => {
    const { router } = await playInline();
    await navigate(router, "/broadcasts");
    const handle = within(popup()).getByRole("button", { name: /^Move player:/ });
    fireEvent.keyDown(handle, { key: "ArrowUp" });
    expect(window.sessionStorage.getItem(ANCHOR_KEY)).not.toBeNull();
    // Escape leaves the pop-up for the page content.
    handle.focus();
    fireEvent.keyDown(handle, { key: "Escape" });
    expect(document.activeElement).toBe(document.getElementById("main"));
  });
});

describe("several streams", () => {
  /** Plays a second stream (the same id as an infohash) from the Play page. */
  async function pickAnother(router: ReturnType<typeof renderApp>["router"]) {
    await navigate(router, "/play");
    const input = await screen.findByRole("textbox", { name: "Stream" });
    fireEvent.change(input, { target: { value: `ih:${ID}` } });
    fireEvent.click(
      within(screen.getByRole("form", { name: "Play a stream" })).getByRole("button", {
        name: "Watch in browser",
      }),
    );
    return screen.findByRole("dialog", { name: /Where should .* open\?/ });
  }

  it("asks before a different stream opens; Cancel changes nothing", async () => {
    const { router, hls } = await playInline();
    const dialog = await pickAnother(router);
    expect(router.state.location.pathname).toBe("/play");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(FakeHls.instances).toEqual([hls]);
    expect(screen.getAllByTestId("player")).toHaveLength(1);
  });

  it("replaces the open stream in its window", async () => {
    const { router, hls } = await playInline();
    const dialog = await pickAnother(router);
    fireEvent.click(within(dialog).getByRole("button", { name: /^Replace Synthetic channel A/ }));
    await waitFor(() => expect(FakeHls.instances).toHaveLength(2));
    expect(hls.destroyed).toBe(true);
    expect(screen.getAllByTestId("player")).toHaveLength(1);
    expect(router.state.location.pathname).toBe("/play");
    expect(popup()).toBeInTheDocument();
  });

  it("opens another pop-up, docks either one and closes them on their own", async () => {
    const { router, hls, video } = await playInline();
    const dialog = await pickAnother(router);
    fireEvent.click(within(dialog).getByRole("button", { name: /^Open another pop-up/ }));
    await waitFor(() => expect(FakeHls.instances).toHaveLength(2));
    expect(hls.destroyed).toBe(false);
    const popups = () => screen.getAllByRole("region", { name: /^Pop-up player/ });
    expect(popups()).toHaveLength(2);
    // The new one is in front; using the other one brings it forward.
    const z = () => popups().map((item) => Number(item.style.zIndex));
    expect(z()).toEqual([0, 1]);
    fireEvent.pointerDown(popups()[0] as HTMLElement);
    expect(z()).toEqual([1, 0]);

    const entries = within(screen.getByRole("navigation", { name: "Now playing" }));
    expect(entries.getAllByRole("link")).toHaveLength(2);
    fireEvent.click(entries.getAllByRole("link")[1] as HTMLElement);
    await waitFor(() => expect(router.state.location.pathname).toBe("/watch"));
    const slot = await screen.findByTestId("player-slot");
    const other = (FakeHls.instances[1] as FakeHls).media;
    if (!other) throw new Error("no second video");
    await waitFor(() => expect(slot).toContainElement(other));
    expect(popup()).toContainElement(video);
    expect(entries.getAllByRole("link")[0]).not.toHaveAttribute("aria-current");
    expect(entries.getAllByRole("link")[1]).toHaveAttribute("aria-current", "page");

    // Expanding the pop-up swaps them, with nothing restarted.
    fireEvent.click(within(popup()).getByRole("button", { name: "Expand player" }));
    await waitFor(() => expect(slot).toContainElement(video));
    expect(popup()).toContainElement(other);
    expect(FakeHls.instances).toHaveLength(2);

    // Stopping the docked one leaves the page; the pop-up plays on.
    fireEvent.click(screen.getByRole("button", { name: "Stop playback" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/play"));
    expect(hls.destroyed).toBe(true);
    expect((FakeHls.instances[1] as FakeHls).destroyed).toBe(false);
    expect(popup()).toContainElement(other);
  });

  it("offers a new tab on the stream's own address and leaves the open one alone", async () => {
    const { router, hls } = await playInline();
    const dialog = await pickAnother(router);
    const link = within(dialog).getByRole("link", { name: /^Open in a new tab/ });
    expect(link).toHaveAttribute("target", "_blank");
    const url = new URL(link.getAttribute("href") ?? "", "http://dash.test");
    expect(url.pathname).toBe("/watch");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      engine: "home",
      network: "ace",
      id: `ih:${ID}`,
    });
    fireEvent.click(link);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(FakeHls.instances).toEqual([hls]);
    expect(hls.destroyed).toBe(false);
  });

  it("moves an open stream to a new tab", async () => {
    const { hls } = await playInline();
    const link = screen.getByRole("link", { name: "Open in new tab" });
    expect(link).toHaveAttribute("href", expect.stringContaining("/watch?engine=home&network=ace"));
    fireEvent.click(link);
    await waitFor(() => expect(hls.destroyed).toBe(true));
  });
});
