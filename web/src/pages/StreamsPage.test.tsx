import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetMockCasts } from "@/mock/cast";
import { mockEngineAnswer } from "@/mock/streams";
import { renderApp, stubApi } from "@/test/render";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";
const ENCODED = "cid%3A0123456789abcdef0123456789abcdef01234567";

function table() {
  return screen.getByRole("table", { name: "Streams" });
}

function total(key: string) {
  const tile = document.querySelector(`[data-total="${key}"]`);
  if (!tile) throw new Error(`no ${key} tile`);
  return tile as HTMLElement;
}

describe("Streams monitor", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetMockCasts();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("lists every engine's streams with totals in the All view", async () => {
    stubApi();
    renderApp("/streams");
    const rows = await within(await screen.findByRole("table", { name: "Streams" })).findAllByRole(
      "button",
      { name: /^Synthetic channel A/ },
    );
    // The same placeholder id runs on two engines; rows stay distinct.
    expect(rows).toHaveLength(2);
    await waitFor(() => expect(within(table()).getByText("28 (9)")).toBeInTheDocument());
    expect(within(table()).getAllByText("Home server").length).toBeGreaterThan(0);
    expect(within(table()).getByText("NAS")).toBeInTheDocument();
    expect(within(table()).getByText("Failed")).toBeInTheDocument();
    expect(within(table()).getByText("Recovering")).toBeInTheDocument();

    await waitFor(() => expect(total("download")).toHaveTextContent(/^Download\d+(\.\d)? MB\/s/));
    expect(total("peers")).toHaveTextContent("34");
    expect(total("peers")).toHaveTextContent("11 served");
    // NAS has no session limit, so the sum has none either.
    expect(total("sessions")).toHaveTextContent("4");
    expect(total("sessions")).toHaveTextContent("no limit");
    expect(total("viewers")).toHaveTextContent("5");
    expect(total("memory")).toHaveTextContent("212 MB");
  });

  it("keeps working engines when one fails, with a banner for the failed one", async () => {
    stubApi();
    renderApp("/streams");
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("Office laptop is not answering");
    expect(banner).toHaveTextContent("connection refused");
    expect(
      await within(table()).findAllByRole("button", { name: /^Synthetic channel A/ }),
    ).toHaveLength(2);
  });

  it("scopes to one engine and hides the engine column", async () => {
    stubApi();
    renderApp("/streams?engine=nas");
    await within(await screen.findByRole("table", { name: "Streams" })).findByRole("button", {
      name: /^Synthetic channel A/,
    });
    expect(within(table()).queryByRole("columnheader", { name: "Engine" })).toBeNull();
    expect(within(table()).getAllByRole("row")).toHaveLength(2);
    await waitFor(() => expect(total("sessions")).toHaveTextContent("1"));
    expect(total("memory")).toHaveTextContent("–");
  });

  it("shows the selected stream's overview with its typed failure, and its viewers", async () => {
    stubApi();
    renderApp("/streams?engine=nas");
    const detail = await screen.findByRole("region", { name: "Stream detail" });
    const failure = await within(detail).findByTestId("stream-failure");
    expect(failure).toHaveTextContent("Start failed: no_peers");
    expect(failure).toHaveTextContent("no peer is sharing this stream");

    const viewersTab = within(detail).getByRole("tab", { name: /Viewers/ });
    fireEvent.mouseDown(viewersTab);
    fireEvent.click(viewersTab);
    const list = await within(detail).findByRole("list", { name: "Viewers" });
    expect(within(list).getByText("10.0.0.8")).toBeInTheDocument();
  });

  it("selects a row by keyboard", async () => {
    stubApi();
    renderApp("/streams?engine=home");
    const buttons = await within(
      await screen.findByRole("table", { name: "Streams" }),
    ).findAllByRole("button", { pressed: false });
    const second = buttons.find((b) => b.textContent?.includes("Synthetic channel B"));
    if (!second) throw new Error("no second row");
    const first = within(table()).getByRole("button", { pressed: true });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute("aria-pressed", "true");
    const detail = screen.getByRole("region", { name: "Stream detail" });
    expect(within(detail).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Synthetic channel B",
    );
  });

  it("kills a stream after confirmation and refreshes the list", async () => {
    const fetchMock = stubApi();
    renderApp("/streams?engine=nas");
    const kill = await within(await screen.findByRole("table", { name: "Streams" })).findByRole(
      "button",
      { name: "Kill Synthetic channel A" },
    );
    fireEvent.click(kill);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Kill Synthetic channel A?");
    expect(dialog).toHaveTextContent("disconnects 1 viewer");
    const listCalls = () =>
      fetchMock.mock.calls.filter(([url, init]) => url === "/e/nas/streams" && !init?.method)
        .length;
    const before = listCalls();
    fireEvent.click(within(dialog).getByRole("button", { name: "Kill stream" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(`/e/nas/streams/ace/${ENCODED}`, { method: "DELETE" });
    await waitFor(() => expect(listCalls()).toBeGreaterThan(before));
  });

  it("keeps the dialog open with the error when a kill fails", async () => {
    stubApi({
      engine: (method) =>
        method === "DELETE" ? new Response("stream cleanup failed", { status: 500 }) : undefined,
    });
    renderApp("/streams?engine=nas");
    fireEvent.click(
      await within(await screen.findByRole("table", { name: "Streams" })).findByRole("button", {
        name: "Kill Synthetic channel A",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Kill stream" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("stream cleanup failed");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("shows an empty state when no stream runs", async () => {
    stubApi({
      engine: (_method, url) =>
        url.endsWith("/streams") ? Response.json({ streams: [] }) : undefined,
    });
    renderApp("/streams?engine=home");
    expect(await screen.findByText("No streams running")).toBeInTheDocument();
  });

  it("links Play to the player for that stream on its engine", async () => {
    stubApi();
    renderApp("/streams");
    const plays = await within(await screen.findByRole("table", { name: "Streams" })).findAllByRole(
      "link",
      { name: "Play Synthetic channel A" },
    );
    const hrefs = plays.map((link) => link.getAttribute("href"));
    expect(hrefs).toContain(`/play?engine=home&network=ace&id=${ENCODED}`);
    expect(hrefs).toContain(`/play?engine=nas&network=ace&id=${ENCODED}`);
  });

  it("hides Cast on an engine with casting off", async () => {
    stubApi();
    renderApp("/streams?engine=nas");
    await within(await screen.findByRole("table", { name: "Streams" })).findByRole("link", {
      name: "Play Synthetic channel A",
    });
    // The summary arrives with the first poll; Cast disappears once it says casting is off.
    await waitFor(() =>
      expect(
        within(table()).queryByRole("button", { name: "Cast Synthetic channel A" }),
      ).toBeNull(),
    );
  });

  it("casts a stream to a renderer on its engine", async () => {
    const posts: { url: string; body?: string }[] = [];
    stubApi({
      engine: (method, url, body) => {
        if (method === "POST" && url.includes("/cast/")) posts.push({ url, body });
        return undefined;
      },
    });
    renderApp("/streams?engine=home");
    fireEvent.click(
      await within(await screen.findByRole("table", { name: "Streams" })).findByRole("button", {
        name: "Cast Synthetic channel A",
      }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Cast Synthetic channel A" });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Cast to Living room TV" }));
    expect(await within(dialog).findByRole("status")).toHaveTextContent(
      "Casting to Living room TV.",
    );
    // Only the stream's network and id go to the engine, never a URL.
    expect(posts).toEqual([
      {
        url: "/e/home/cast/targets/a1b2c3d4e5f60718/play",
        body: JSON.stringify({ network: "ace", id: ID }),
      },
    ]);
    expect(within(dialog).getByRole("link", { name: "Open Cast devices" })).toHaveAttribute(
      "href",
      "/cast?engine=home",
    );
  });

  it("shows a renderer's refusal in the picker", async () => {
    stubApi();
    renderApp("/streams?engine=home");
    fireEvent.click(
      await within(await screen.findByRole("table", { name: "Streams" })).findByRole("button", {
        name: "Cast Synthetic channel A",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Cast to Kitchen speaker" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The renderer refused the command.",
    );
  });

  it("keeps the picker open while a cast is pending, then shows the result", async () => {
    let release: (response: Response) => void = () => {};
    stubApi({
      engine: (method, url) =>
        method === "POST" && url.endsWith("/play")
          ? (new Promise<Response>((resolve) => {
              release = resolve;
            }) as unknown as Response)
          : undefined,
    });
    renderApp("/streams?engine=home");
    fireEvent.click(
      await within(await screen.findByRole("table", { name: "Streams" })).findByRole("button", {
        name: "Cast Synthetic channel A",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(await within(dialog).findByRole("button", { name: "Cast to Living room TV" }));
    const busy = await within(dialog).findByRole("button", { name: "Casting to Living room TV…" });
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).queryByRole("button", { name: "Close" })).toBeNull();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await act(async () => {
      release(Response.json({ error: "renderer_fault", message: "UPnP 714" }, { status: 502 }));
    });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The renderer refused the command. UPnP 714",
    );
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("opens the stream sheet from a card", async () => {
    stubApi();
    renderApp("/streams?engine=nas");
    const cards = await screen.findByRole("list", { name: "Streams" });
    fireEvent.click(within(cards).getByRole("button", { name: /^Synthetic channel A/ }));
    const sheet = await screen.findByRole("dialog", { name: "Stream detail" });
    expect(within(sheet).getByRole("button", { name: "Kill" })).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "Play" })).toHaveAttribute(
      "href",
      `/play?engine=nas&network=ace&id=${ENCODED}`,
    );
    expect(within(sheet).getByText(ID, { exact: false })).toBeInTheDocument();
  });

  it("closes the sheet after a kill instead of showing another stream", async () => {
    const killed = new Set<string>();
    stubApi({
      engine: (method, url) => {
        if (method === "DELETE") {
          killed.add(url);
          return new Response(null, { status: 204 });
        }
        if (url === "/e/home/streams" && killed.size > 0) {
          const streams = mockEngineAnswer("GET", url)?.body as { streams: { id: string }[] };
          return Response.json({ streams: streams.streams.filter((s) => s.id !== ID) });
        }
        return undefined;
      },
    });
    renderApp("/streams?engine=home");
    const cards = await screen.findByRole("list", { name: "Streams" });
    fireEvent.click(await within(cards).findByRole("button", { name: /^Synthetic channel A/ }));
    const sheet = await screen.findByRole("dialog", { name: "Stream detail" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Kill" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Kill stream" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Stream detail" })).toBeNull());
    await waitFor(() =>
      expect(within(cards).queryByRole("button", { name: /^Synthetic channel A/ })).toBeNull(),
    );
    expect(screen.queryByRole("dialog", { name: "Stream detail" })).toBeNull();
  });

  describe("polling", () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("marks a failing engine's rows stale, then drops them, backing off its polling", async () => {
      let homeDown = false;
      const fetchMock = stubApi({
        engine: (_method, url) =>
          homeDown && url.startsWith("/e/home/")
            ? Response.json(
                { error: { code: "engine_unreachable", message: "connection reset" } },
                { status: 502 },
              )
            : undefined,
      });
      renderApp("/streams");
      await waitFor(() => expect(within(table()).getByText("28 (9)")).toBeInTheDocument());
      await waitFor(() => expect(total("peers")).toHaveTextContent("34"));
      const calls = (path: string) => fetchMock.mock.calls.filter(([url]) => url === path).length;

      homeDown = true;
      await act(() => vi.advanceTimersByTimeAsync(3_100));
      // One failed poll: rows stay, dimmed, and their old statuses leave the totals.
      await waitFor(() =>
        expect(screen.getByText("Home server is not answering")).toBeInTheDocument(),
      );
      const stale = document.querySelectorAll('tr[data-stale="true"]');
      expect(stale.length).toBe(3);
      expect(screen.getByText(/last known streams are shown dimmed/)).toBeInTheDocument();
      await waitFor(() => expect(total("peers")).toHaveTextContent("0"));

      // Backoff: no list poll at the normal interval, and no /engine poll while failing.
      const lists = calls("/e/home/streams");
      const summaries = calls("/e/home/engine");
      await act(() => vi.advanceTimersByTimeAsync(6_000));
      expect(calls("/e/home/streams")).toBe(lists);
      expect(calls("/e/home/engine")).toBe(summaries);
      expect(within(table()).getByText("NAS")).toBeInTheDocument();

      // The retry at 15 s fails too: the rows are dropped.
      await act(() => vi.advanceTimersByTimeAsync(9_500));
      expect(calls("/e/home/streams")).toBe(lists + 1);
      await waitFor(() => expect(within(table()).queryByText("28 (9)")).toBeNull());
      expect(document.querySelector('[data-engine-error="home"]')).toHaveTextContent(
        "Its streams are missing from this view",
      );
      expect(within(table()).getByText("NAS")).toBeInTheDocument();
    });

    it("polls the default-selected stream every 2 seconds and the others every 3", async () => {
      const fetchMock = stubApi();
      renderApp("/streams?engine=home");
      await waitFor(() => expect(within(table()).getByText("28 (9)")).toBeInTheDocument());
      const count = (id: string) =>
        fetchMock.mock.calls.filter(([url]) => url === `/e/home/streams/ace/${id}/status`).length;
      const first = count(ENCODED);
      const other = count("ih%3A0123456789abcdef0123456789abcdef01234567");
      await act(() => vi.advanceTimersByTimeAsync(2_100));
      expect(count(ENCODED)).toBeGreaterThan(first);
      expect(count("ih%3A0123456789abcdef0123456789abcdef01234567")).toBe(other);
    });
  });

  it("marks viewers playing through this dashboard", async () => {
    stubApi();
    renderApp("/streams?engine=home");
    const detail = await screen.findByRole("region", { name: "Stream detail" });
    const viewersTab = within(detail).getByRole("tab", { name: /Viewers/ });
    fireEvent.mouseDown(viewersTab);
    fireEvent.click(viewersTab);
    const list = await within(detail).findByRole("list", { name: "Viewers" });
    const marked = list.querySelectorAll("[data-own-viewer]");
    expect(marked).toHaveLength(1);
    expect(marked[0]?.closest("li")).toHaveTextContent("172.18.0.3");
    expect(within(detail).getByText(/show its address \(172\.18\.0\.3\)/)).toBeInTheDocument();
  });

  it("warns that a start in progress may continue when killing a resolving stream", async () => {
    stubApi();
    renderApp("/streams?engine=home");
    const kill = await within(await screen.findByRole("table", { name: "Streams" })).findByRole(
      "button",
      { name: "Kill demo-broadcast" },
    );
    await waitFor(() => expect(within(table()).getByText("Resolving")).toBeInTheDocument());
    fireEvent.click(kill);
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByTestId("kill-starting-note")).toHaveTextContent("still resolving");
  });

  it("shows normalization as not active when the engine reports none", async () => {
    stubApi();
    renderApp("/streams?engine=home");
    const detail = await screen.findByRole("region", { name: "Stream detail" });
    await waitFor(() => expect(within(detail).getByText("not active")).toBeInTheDocument());
  });

  it("closes the sheet when its stream disappears from the list", async () => {
    let gone = false;
    stubApi({
      engine: (_method, url) => {
        if (!gone || url !== "/e/nas/streams") return undefined;
        return Response.json({ streams: [] });
      },
    });
    renderApp("/streams?engine=nas");
    const cards = await screen.findByRole("list", { name: "Streams" });
    fireEvent.click(await within(cards).findByRole("button", { name: /^Synthetic channel A/ }));
    await screen.findByRole("dialog", { name: "Stream detail" });
    gone = true;
    // The next list poll (3 s) no longer has the stream.
    await waitFor(
      () => expect(screen.queryByRole("dialog", { name: "Stream detail" })).toBeNull(),
      { timeout: 5_000 },
    );
  });
});
