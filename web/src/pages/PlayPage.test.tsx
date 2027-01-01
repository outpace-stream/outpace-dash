import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockHistory } from "@/mock/history";
import { renderApp, stubApi } from "@/test/render";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "0123456789abcdef0123456789abcdef01234567";
const TVBUS = "12R813tVL89596Gs7ZZzu69PJGfA1ayFy9S9nbRBXKtr5iJpZGo";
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

async function enterStream(value = ID) {
  const input = await screen.findByRole("textbox", { name: "Stream" });
  fireEvent.change(input, { target: { value } });
  return input;
}

const form = () => screen.getByRole("form", { name: "Play a stream" });

/** A history of two rows whose DELETE removes the row it names. */
function stubTwoRows() {
  let rows = mockHistory().entries.slice(0, 2);
  stubApi({
    history: (method, url) => {
      if (method === "DELETE") {
        const id = new URL(url, "http://test.invalid").searchParams.get("id");
        rows = rows.filter((row) => row.id !== id);
        return new Response(null, { status: 204 });
      }
      return Response.json({ entries: rows });
    },
  });
}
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
    const { router } = renderApp("/play?engine=home");
    await enterStream();
    fireEvent.click(formButton("Start headless"));
    await screen.findByLabelText("Starting");
    // Play abandons the start in flight; a second start begins a new attempt.
    fireEvent.click(formButton("Watch in browser"));
    await screen.findByTestId("player");
    // Watching opens the Now playing page; back on Play, a second start begins a new attempt.
    await act(async () => {
      await router.navigate({ to: "/play" });
    });
    await enterStream();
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

  it("on a phone, focuses Stop, stops on Escape and returns to the stream input", async () => {
    phoneViewport(true);
    stubApi();
    const { router } = renderApp("/play?engine=home");
    await enterStream();
    const trigger = formButton("Watch in browser");
    trigger.focus();
    fireEvent.click(trigger);
    const player = await screen.findByTestId("player");
    expect(router.state.location.pathname).toBe("/watch");
    const stop = within(player).getByRole("button", { name: "Stop playback" });
    await waitFor(() => expect(stop).toHaveFocus());

    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("player")).toBeNull());
    await waitFor(() => expect(router.state.location.pathname).toBe("/play"));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Stream" })).toHaveFocus());
  });

  it("leaves Escape alone when the player is inline on a wide screen", async () => {
    stubApi();
    const { router } = renderApp("/play?engine=home");
    await enterStream();
    fireEvent.click(formButton("Watch in browser"));
    await screen.findByTestId("player");
    expect(router.state.location.pathname).toBe("/watch");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByTestId("player")).toBeInTheDocument();
  });

  it("has no tabs: only the form and the history", async () => {
    stubApi();
    renderApp("/play?engine=home");
    await screen.findByRole("textbox", { name: "Stream" });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByTestId("player-slot")).toBeNull();
  });

  it("lists the play history and watches a row on its own engine, on Now playing", async () => {
    stubApi();
    const { router } = renderApp("/play?engine=home");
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
    expect(router.state.location.pathname).toBe("/watch");
    expect(screen.getByTestId("watch-title")).toHaveTextContent("Synthetic Demo Channel");
    expect(
      within(screen.getByRole("navigation", { name: "Now playing" })).getByRole("link"),
    ).toHaveAttribute("aria-current", "page");
  });

  it("searches the whole history", async () => {
    const urls: string[] = [];
    const old = {
      engine: "home",
      network: "ace",
      id: `ih:${ID}`,
      name: "Canción sintética",
      last_played: 1,
      plays: 1,
    };
    stubApi({
      history: (_method, url) => {
        urls.push(url);
        const { entries } = mockHistory();
        // The old entry is past the recent list's limit.
        return Response.json({
          entries: url.includes("limit=1000") ? [...entries.slice(0, 1), old] : entries,
        });
      },
    });
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    const rows = () => within(history).queryAllByTestId("history-row");
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(urls).toEqual(["/api/history"]);

    const input = within(history).getByRole("searchbox", { name: "Search history" });
    fireEvent.change(input, { target: { value: "sintetica CANCION" } });
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveTextContent("Canción sintética");
    expect(within(history).getByRole("status")).toHaveTextContent("1 entry found");
    fireEvent.change(input, { target: { value: "nowhere" } });
    expect(within(history).getByText("No stream in the history matches.")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "" } });
    await waitFor(() => expect(rows()).toHaveLength(3));
  });

  it("removes one history entry at once and asks the server to", async () => {
    const deletes: string[] = [];
    let answer: ((response: Response) => void) | undefined;
    stubApi({
      history: (method, url) => {
        if (method !== "DELETE") return Response.json(mockHistory());
        deletes.push(url);
        // The server answers only when the test says so: the row must go before that.
        return new Promise<Response>((resolve) => {
          answer = resolve;
        }) as unknown as Response;
      },
    });
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    expect(await within(history).findAllByTestId("history-row")).toHaveLength(3);
    fireEvent.click(
      within(history).getByRole("button", { name: "Remove Synthetic Demo Channel from history" }),
    );
    await waitFor(() => expect(within(history).getAllByTestId("history-row")).toHaveLength(2));
    expect(within(history).queryByText("Synthetic Demo Channel")).toBeNull();
    expect(deletes).toEqual([`/api/history?engine=home&network=ace&id=cid%3A${ID}`]);
    await act(async () => answer?.(new Response(null, { status: 204 })));
  });

  it("clears the selected engine's history after a confirmation naming it", async () => {
    let cleared = false;
    const deletes: string[] = [];
    stubApi({
      history: (method, url) => {
        if (method === "DELETE") {
          deletes.push(url);
          cleared = true;
          return new Response(null, { status: 204 });
        }
        const body = mockHistory();
        if (cleared)
          return Response.json({ entries: body.entries.filter((e) => e.engine !== "home") });
        // The pane's list is capped across engines; the engine's own full list is longer.
        if (url === "/api/history?engine=home&limit=1000") {
          const home = body.entries.filter((e) => e.engine === "home");
          return Response.json({ entries: [...home, ...home, { ...home[0], id: "ih:more" }] });
        }
        return Response.json(body);
      },
    });
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    expect(await within(history).findAllByTestId("history-row")).toHaveLength(3);
    fireEvent.click(within(history).getByRole("button", { name: "Clear history" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Clear the history of Home server?",
    });
    expect(
      await within(dialog).findByText(/This removes 5 entries that Home server/),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear 5 entries" }));
    await waitFor(() => expect(within(history).getAllByTestId("history-row")).toHaveLength(1));
    expect(deletes).toEqual(["/api/history?engine=home"]);
    // Focus starts again from the list, and the change is announced.
    const heading = within(history).getByRole("heading", { name: "History" });
    await waitFor(() => expect(heading).toHaveFocus());
    await waitFor(() =>
      expect(within(history).getByRole("status")).toHaveTextContent(
        "Cleared 5 entries of Home server",
      ),
    );
    // The button stays: the engine's full history is not what the capped list shows.
    expect(within(history).getByRole("button", { name: "Clear history" })).toBeInTheDocument();
  });

  it("offers to clear an engine whose rows the capped list does not show", async () => {
    stubApi({
      history: (_method, url) =>
        url === "/api/history?engine=home&limit=1000"
          ? Response.json({ entries: [{ ...mockHistory().entries[0], id: "ih:old" }] })
          : // Only another engine's rows fit in the list.
            Response.json({ entries: mockHistory().entries.filter((e) => e.engine !== "home") }),
    });
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    await within(history).findAllByTestId("history-row");
    fireEvent.click(within(history).getByRole("button", { name: "Clear history" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      await within(dialog).findByRole("button", { name: "Clear 1 entry" }),
    ).toBeInTheDocument();
  });

  it("returns focus to Clear history when the confirmation is cancelled", async () => {
    stubApi();
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    await within(history).findAllByTestId("history-row");
    const clear = within(history).getByRole("button", { name: "Clear history" });
    fireEvent.click(clear);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(clear));
  });

  it("moves focus to the next row, else the previous one, else the heading", async () => {
    stubTwoRows();
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    expect(await within(history).findAllByTestId("history-row")).toHaveLength(2);
    const removeButtons = () => within(history).getAllByRole("button", { name: /^Remove / });
    const [first, second] = removeButtons() as [HTMLElement, HTMLElement];
    const secondName = second.getAttribute("aria-label");
    first.focus();
    fireEvent.click(first);
    // The first row had a next row.
    expect(second).toHaveFocus();
    await waitFor(() => expect(within(history).getAllByTestId("history-row")).toHaveLength(1));
    expect(within(history).getByRole("status")).toHaveTextContent(/^Removed /);
    // The last row left: nothing below or above, so the heading.
    expect(second.getAttribute("aria-label")).toBe(secondName);
    fireEvent.click(second);
    expect(within(history).getByRole("heading", { name: "History" })).toHaveFocus();
    await waitFor(() => expect(within(history).queryAllByTestId("history-row")).toHaveLength(0));
  });

  it("moves focus to the previous row when the last row goes", async () => {
    stubTwoRows();
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    expect(await within(history).findAllByTestId("history-row")).toHaveLength(2);
    const [first, second] = within(history).getAllByRole("button", { name: /^Remove / }) as [
      HTMLElement,
      HTMLElement,
    ];
    fireEvent.click(second);
    expect(first).toHaveFocus();
    await waitFor(() => expect(within(history).getAllByTestId("history-row")).toHaveLength(1));
  });

  it("puts a refused removal back and says why", async () => {
    stubApi({
      history: (method) =>
        method === "DELETE"
          ? Response.json({ error: "history_failed", message: "disk I/O error" }, { status: 500 })
          : Response.json(mockHistory()),
    });
    renderApp("/play?engine=home");
    const history = await screen.findByRole("region", { name: "Play history" });
    await within(history).findAllByTestId("history-row");
    fireEvent.click(
      within(history).getByRole("button", { name: "Remove Synthetic Demo Channel from history" }),
    );
    expect(await within(history).findByRole("alert")).toHaveTextContent(
      "Could not remove Synthetic Demo Channel: disk I/O error",
    );
    expect(within(history).getAllByTestId("history-row")).toHaveLength(3);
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

  describe("TVBus", () => {
    const LINK = `tvbus://${TVBUS}`;
    const urls = (fetchMock: ReturnType<typeof stubApi>) =>
      fetchMock.mock.calls.map(([input, init]) => `${init?.method ?? "GET"} ${String(input)}`);

    it("starts a pasted tvbus:// link on its own network", async () => {
      const fetchMock = stubApi();
      renderApp("/play?engine=home");
      await enterStream(`TVBUS://${TVBUS}`);
      expect(
        within(form()).getByText(`TVBus channel (experimental): tvbus/${TVBUS}`),
      ).toBeInTheDocument();
      expect(within(form()).queryByRole("checkbox")).toBeNull();
      expect(within(form()).getByRole("link", { name: "Open in VLC" })).toHaveAttribute(
        "href",
        `vlc://http://192.168.1.10:6878/streams/tvbus/${TVBUS}`,
      );
      fireEvent.click(formButton("Start headless"));
      await screen.findByRole("list", { name: "Start progress" });
      expect(urls(fetchMock)).toContain(`POST /e/home/streams/tvbus/${TVBUS}`);
      expect(screen.queryByTestId("tvbus-off")).toBeNull();
    });

    it("watches it through the engine's tvbus manifest", async () => {
      stubApi();
      const { container } = renderApp("/play?engine=home");
      await enterStream(LINK);
      fireEvent.click(formButton("Watch in browser"));
      await screen.findByTestId("player");
      expect(container.ownerDocument.querySelector("video")).toHaveAttribute(
        "src",
        `/e/home/streams/tvbus/${TVBUS}.m3u8`,
      );
    });

    it("explains an engine with TVBus off, links the setting and sends nothing", async () => {
      const fetchMock = stubApi();
      renderApp("/play?engine=nas");
      await enterStream(LINK);
      const notice = await within(form()).findByTestId("tvbus-off");
      expect(notice).toHaveTextContent("TVBus is off on NAS");
      expect(within(notice).getByRole("link", { name: "tvbus.enabled" })).toHaveAttribute(
        "href",
        "/settings?engine=nas&group=tvbus",
      );
      expect(formButton("Watch in browser")).toBeDisabled();
      expect(formButton("Start headless")).toBeDisabled();
      fireEvent.submit(form());
      expect(urls(fetchMock).some((url) => url.includes("/streams/tvbus/"))).toBe(false);
      await enterStream();
      expect(within(form()).queryByTestId("tvbus-off")).toBeNull();
      expect(formButton("Watch in browser")).toBeEnabled();
    });

    it("does not claim TVBus is off while the networks load or fail", async () => {
      let answer: (response: Response) => void = () => {};
      const fetchMock = stubApi({
        engine: (_method, url) =>
          url === "/e/home/networks"
            ? (new Promise<Response>((resolve) => {
                answer = resolve;
              }) as unknown as Response)
            : undefined,
      });
      renderApp("/play?engine=home");
      await enterStream(LINK);
      await waitFor(() => expect(urls(fetchMock)).toContain("GET /e/home/networks"));
      expect(screen.queryByTestId("tvbus-off")).toBeNull();
      expect(formButton("Start headless")).toBeEnabled();
      await act(async () => answer(new Response(null, { status: 500 })));
      expect(screen.queryByTestId("tvbus-off")).toBeNull();
      expect(formButton("Start headless")).toBeEnabled();
    });

    it("explains a refused start and a failed player, whatever opened them", async () => {
      // The answer comes only once asked again: the form does not know yet when it starts.
      let known = false;
      stubApi({
        engine: (method, url) => {
          if (url === "/e/home/networks") {
            return known
              ? Response.json({ networks: ["ace"] })
              : new Response(null, { status: 500 });
          }
          if (url.startsWith("/e/home/streams/tvbus/")) {
            known = method === "POST" || known;
            return Response.json(
              { error: { code: "not_found", message: "not found" } },
              { status: 404 },
            );
          }
          return undefined;
        },
      });
      const { router } = renderApp("/play?engine=home");
      await enterStream(LINK);
      fireEvent.click(formButton("Start headless"));
      const panel = await screen.findByTestId("start-panel");
      expect(await within(panel).findByTestId("tvbus-off")).toHaveTextContent("Home server");

      await act(async () => {
        await router.navigate({
          to: "/watch",
          search: { engine: "home", network: "tvbus", id: TVBUS },
        });
      });
      const player = await screen.findByTestId("player");
      fireEvent.error(player.querySelector("video") as HTMLVideoElement);
      expect(await within(player).findByTestId("tvbus-off")).toBeInTheDocument();
      expect(within(player).queryByTestId("playback-fallback")).toBeNull();
    });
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
});
