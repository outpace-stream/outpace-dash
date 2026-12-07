import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderApp, stubApi } from "@/test/render";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "0123456789abcdef0123456789abcdef01234567";
const STATUS = `/e/home/streams/ace/cid:${ID}/status`;

function status(phase: string) {
  return Response.json({ network: "ace", id: `cid:${ID}`, phase, reason: null, error: null });
}

describe("Now playing page", () => {
  beforeEach(() => {
    window.localStorage.clear();
    // jsdom has no Media Source Extensions; a native-HLS answer gives the player a path to run.
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("says nothing is playing and links to Play", async () => {
    stubApi();
    renderApp("/watch?engine=home");
    expect(await screen.findByText("Nothing is playing in the browser")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Play" })).toHaveAttribute(
      "href",
      "/play?engine=home",
    );
    expect(screen.queryByRole("navigation", { name: "Now playing" })).toBeNull();
  });

  it("opens the player from a link and drops the stream from the URL", async () => {
    stubApi({
      engine: (method, url) => (method === "GET" && url === STATUS ? status("playing") : undefined),
    });
    const { router } = renderApp(`/watch?engine=home&network=ace&id=cid:${ID}`);
    expect(await screen.findByRole("region", { name: "Player" })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toEqual({ engine: "home" }));
    expect(screen.getByTestId("player-slot")).toContainElement(screen.getByTestId("player"));
    // Still open after the URL changed.
    expect(screen.getByRole("region", { name: "Player" })).toBeInTheDocument();
  });

  it("ignores a malformed linked stream", async () => {
    stubApi();
    renderApp("/watch?engine=home&id=has%20space");
    expect(await screen.findByText("Nothing is playing in the browser")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Player" })).toBeNull();
  });

  it("explains and clears a link to an engine that is not configured", async () => {
    stubApi();
    const { router } = renderApp(`/watch?engine=gone&id=cid:${ID}`);
    expect(await screen.findByText(/engine "gone" is not configured/)).toBeInTheDocument();
    // The shell also drops the unknown scope; the stream params must go either way.
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("id"));
    expect(router.state.location.search).not.toHaveProperty("network");
    expect(screen.queryByRole("region", { name: "Player" })).toBeNull();
  });

  it("explains and clears a link with an invalid network", async () => {
    stubApi();
    const { router } = renderApp(`/watch?engine=home&network=ACE..x&id=cid:${ID}`);
    expect(await screen.findByText(/invalid provider network/)).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toEqual({ engine: "home" }));
    expect(screen.queryByRole("region", { name: "Player" })).toBeNull();
  });
});
