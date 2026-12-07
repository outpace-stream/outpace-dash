import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderApp, stubApi } from "@/test/render";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "0123456789abcdef0123456789abcdef01234567";
const STATUS = `/e/home/streams/ace/cid:${ID}/status`;
const START = `/e/home/streams/ace/cid:${ID}`;

function status(phase: string, reason: string | null = null) {
  return Response.json({ network: "ace", id: `cid:${ID}`, phase, reason, error: null, peers: 0 });
}

/** jsdom has no Media Source Extensions; a native-HLS answer gives the player a path to run. */
function nativeHlsVideo() {
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
}

function phoneViewport(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  );
}

async function enterStream() {
  const input = await screen.findByRole("textbox", { name: "Stream" });
  fireEvent.change(input, { target: { value: ID } });
  return input;
}

const form = () => screen.getByRole("form", { name: "Play a stream" });
const formButton = (name: string) =>
  within(form()).getByRole("button", { name: new RegExp(`^${name}$`) });

describe("Play page", () => {
  beforeEach(() => {
    window.localStorage.clear();
    nativeHlsVideo();
    phoneViewport(false);
  });

  afterEach(() => {
    // Unmount while the media stubs are still in place.
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not reuse a cached end: the player waits for this attempt's start", async () => {
    let phase = "ended";
    stubApi({
      engine: (method, url) => {
        if (method === "POST" && url === START) return status("resolving", null);
        if (method === "GET" && url === STATUS) return status(phase, "idle");
        return undefined;
      },
    });
    renderApp("/play?engine=home");
    await enterStream();
    fireEvent.click(formButton("Start headless"));
    const panel = await screen.findByTestId("start-panel");
    await within(panel).findByText(/The stream ended\. Nobody joined/);

    fireEvent.click(within(panel).getByRole("button", { name: "Watch in browser" }));
    const player = await screen.findByTestId("player");
    // The engine still holds the earlier run's end: not this attempt's.
    expect(within(player).getByRole("status")).toHaveTextContent("Starting the stream");
    expect(within(player).queryByText(/Stream ended|The stream ended/)).toBeNull();

    phase = "resolving";
    await waitFor(
      () => expect(within(player).getByRole("status")).toHaveTextContent("Resolving the stream"),
      { timeout: 4_000 },
    );
  });

  it("ignores the answer of a start that was overtaken", async () => {
    let releaseFirst: (response: Response) => void = () => {};
    let starts = 0;
    stubApi({
      engine: (method, url) => {
        if (method === "POST" && url === START) {
          starts += 1;
          if (starts === 1) {
            return new Promise<Response>((resolve) => {
              releaseFirst = resolve;
            }) as unknown as Response;
          }
          return status("connecting");
        }
        if (method === "GET" && url === STATUS) return status("connecting");
        return undefined;
      },
    });
    renderApp("/play?engine=home");
    await enterStream();
    fireEvent.click(formButton("Start headless"));
    await screen.findByLabelText("Starting");
    // Play abandons the start in flight; a second start begins a new attempt.
    fireEvent.click(formButton("Watch in browser"));
    await screen.findByTestId("player");
    // Watching opens the stream's tab; back on Play, a second start begins a new attempt.
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Play" }));
    fireEvent.click(formButton("Start headless"));
    const panel = await screen.findByTestId("start-panel");
    await within(panel).findByRole("list", { name: "Start progress" });

    await act(async () => {
      releaseFirst(
        Response.json({ error: { code: "boom", message: "first start" } }, { status: 500 }),
      );
    });
    expect(within(panel).queryByText(/first start/)).toBeNull();
    expect(within(panel).getByRole("list", { name: "Start progress" })).toBeInTheDocument();
    expect(within(panel).queryByLabelText("Starting")).toBeNull();
  });

  it("keeps Play for an HLS origin when the engine relays it with managed HLS", async () => {
    stubApi({
      engine: (method, url) => {
        if (method === "GET" && url === "/e/home/engine") {
          return Response.json({
            version: "1.5.0",
            features: { search: false, managed_hls: true },
          });
        }
        if (method === "POST" && url === START) {
          return Response.json(
            { error: { code: "origin_hls", message: "origin" } },
            { status: 409 },
          );
        }
        return undefined;
      },
    });
    renderApp("/play?engine=home");
    await enterStream();
    fireEvent.click(formButton("Start headless"));
    const panel = await screen.findByTestId("start-panel");
    expect(await within(panel).findByTestId("managed-hls")).toHaveTextContent(
      /relays it with managed HLS/,
    );
    expect(within(panel).getByRole("button", { name: "Watch in browser" })).toBeInTheDocument();
    expect(within(panel).queryByTestId("playback-fallback")).toBeNull();
  });

  it("offers the engine URL for an HLS origin when managed HLS is off", async () => {
    stubApi({
      engine: (method, url) => {
        if (method === "GET" && url === "/e/home/engine") {
          return Response.json({
            version: "1.5.0",
            features: { search: false, managed_hls: false },
          });
        }
        if (method === "POST" && url === START) {
          return Response.json(
            { error: { code: "origin_hls", message: "origin" } },
            { status: 409 },
          );
        }
        return undefined;
      },
    });
    renderApp("/play?engine=home");
    await enterStream();
    fireEvent.click(formButton("Start headless"));
    const panel = await screen.findByTestId("start-panel");
    const fallback = await within(panel).findByTestId("playback-fallback");
    expect(fallback).toHaveTextContent(/enable managed HLS on the engine/);
    expect(within(panel).queryByRole("button", { name: "Watch in browser" })).toBeNull();
    expect(within(panel).queryByTestId("managed-hls")).toBeNull();
  });

  it("on a phone, focuses Close, closes on Escape and returns focus", async () => {
    phoneViewport(true);
    stubApi();
    renderApp("/play?engine=home");
    await enterStream();
    const trigger = formButton("Watch in browser");
    trigger.focus();
    fireEvent.click(trigger);
    const player = await screen.findByTestId("player");
    const close = within(player).getByRole("button", { name: "Close player" });
    await waitFor(() => expect(close).toHaveFocus());

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("player")).toBeNull());
    expect(trigger).toHaveFocus();
  });

  it("leaves focus and Escape alone when the player is inline", async () => {
    stubApi();
    renderApp("/play?engine=home");
    await enterStream();
    const trigger = formButton("Watch in browser");
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByTestId("player");
    expect(trigger).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("player")).toBeInTheDocument();
  });

  it("opens the player from a link and drops the stream from the URL", async () => {
    stubApi({
      engine: (method, url) => (method === "GET" && url === STATUS ? status("playing") : undefined),
    });
    const { router } = renderApp(`/play?engine=home&network=ace&id=cid:${ID}`);
    expect(await screen.findByRole("region", { name: "Player" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Stream", hidden: true })).toHaveValue(`cid:${ID}`);
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ engine: "home", tab: "stream" }),
    );
    expect(screen.getByRole("tab", { name: /^cid:01234567/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // Still open after the URL changed.
    expect(screen.getByRole("region", { name: "Player" })).toBeInTheDocument();
  });

  it("ignores a malformed linked stream", async () => {
    stubApi();
    renderApp("/play?engine=home&id=has%20space");
    expect(await screen.findByRole("textbox", { name: "Stream" })).toHaveValue("");
    expect(screen.queryByRole("region", { name: "Player" })).toBeNull();
  });

  it("explains and clears a link to an engine that is not configured", async () => {
    stubApi();
    const { router } = renderApp(`/play?engine=gone&id=cid:${ID}`);
    expect(await screen.findByText(/engine "gone" is not configured/)).toBeInTheDocument();
    // The shell also drops the unknown scope; the stream params must go either way.
    await waitFor(() => expect(router.state.location.search).not.toHaveProperty("id"));
    expect(router.state.location.search).not.toHaveProperty("network");
    expect(screen.queryByRole("region", { name: "Player" })).toBeNull();
  });

  it("explains and clears a link with an invalid network", async () => {
    stubApi();
    const { router } = renderApp(`/play?engine=home&network=ACE..x&id=cid:${ID}`);
    expect(await screen.findByText(/invalid provider network/)).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toEqual({ engine: "home" }));
    expect(screen.queryByRole("region", { name: "Player" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Stream" })).toHaveValue("");
  });

  it("lists the play history and watches a row on its own engine, in the stream's tab", async () => {
    stubApi();
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    const rows = await within(history).findAllByTestId("history-row");
    expect(rows).toHaveLength(3);
    expect(within(rows[0] as HTMLElement).getByText("Synthetic Demo Channel")).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("Unnamed stream")).toBeInTheDocument();
    fireEvent.click(
      within(rows[0] as HTMLElement).getByRole("button", {
        name: "Watch in browser: Synthetic Demo Channel",
      }),
    );
    await screen.findByTestId("player");
    expect(screen.getByRole("tab", { name: "Synthetic Demo Channel" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("says why when history is off on the server", async () => {
    stubApi({
      history: () =>
        Response.json(
          { error: "history_unavailable", message: "history is unavailable: disabled" },
          { status: 503 },
        ),
    });
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    expect(
      await within(history).findByText(/History is off on the dashboard server/),
    ).toBeInTheDocument();
  });

  it("links Open in VLC to the engine's public URL once the stream is valid", async () => {
    stubApi();
    renderApp("/play?engine=home");
    await enterStream();
    expect(within(form()).getByRole("link", { name: "Open in VLC" })).toHaveAttribute(
      "href",
      `vlc://http://192.168.1.10:6878/streams/ace/cid:${ID}`,
    );
  });

  it("disables the Search tab on an engine with search off", async () => {
    stubApi();
    renderApp("/play?engine=nas");
    await waitFor(() => expect(screen.getByRole("tab", { name: "Search" })).toBeDisabled());
    expect(screen.getByRole("tab", { name: "Play" })).toHaveAttribute("aria-selected", "true");
  });
});
