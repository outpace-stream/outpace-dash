import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockAnswer } from "@/mock/answer";
import { resetMockCasts } from "@/mock/cast";
import { mockEngineAnswer } from "@/mock/streams";
import { renderApp, stubApi } from "@/test/render";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";
const ENCODED = "cid%3A0123456789abcdef0123456789abcdef01234567";

function table() {
  return screen.getByRole("table", { name: "Activity" });
}

function total(key: string) {
  const tile = document.querySelector(`[data-total="${key}"]`);
  if (!tile) throw new Error(`no ${key} tile`);
  return tile as HTMLElement;
}

describe("Overview", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetMockCasts();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("lists the selected engine's streams with its totals", async () => {
    stubApi();
    renderApp("/overview");
    const rows = await within(await screen.findByRole("table", { name: "Activity" })).findAllByRole(
      "button",
      { name: /^Synthetic channel A/ },
    );
    // The first reachable engine (Home server) is shown; NAS's copy of the stream is not.
    expect(rows).toHaveLength(1);
    await waitFor(() => expect(within(table()).getByText("28 (9)")).toBeInTheDocument());
    expect(within(table()).queryByRole("columnheader", { name: "Engine" })).toBeNull();
    expect(within(table()).getByText("Recovering")).toBeInTheDocument();
    expect(within(table()).queryByText("Failed")).toBeNull();

    await waitFor(() => expect(total("download")).toHaveTextContent(/^Download\d+(\.\d)? MB\/s/));
    expect(total("peers")).toHaveTextContent("34");
    // 11 served by streams plus the 3 peers the ingesting broadcast serves.
    expect(total("peers")).toHaveTextContent("14 served");
    expect(total("sessions")).toHaveTextContent("3");
    expect(total("memory")).toHaveTextContent("212 MB");
  });

  it("shows a banner when the selected engine fails", async () => {
    stubApi();
    renderApp("/overview?engine=office");
    const banner = await screen.findByRole("alert");
    expect(banner).toHaveTextContent("Office laptop is not answering");
    expect(banner).toHaveTextContent("connection refused");
  });

  it("scopes to one engine and hides the engine column", async () => {
    stubApi();
    renderApp("/overview?engine=nas");
    await within(await screen.findByRole("table", { name: "Activity" })).findByRole("button", {
      name: /^Synthetic channel A/,
    });
    expect(within(table()).queryByRole("columnheader", { name: "Engine" })).toBeNull();
    expect(within(table()).getAllByRole("row")).toHaveLength(3);
    await waitFor(() => expect(total("sessions")).toHaveTextContent("2"));
    expect(total("memory")).toHaveTextContent("–");
  });

  it("sorts by a column header, remembers it and selects the first row in order", async () => {
    stubApi();
    renderApp("/overview?engine=home");
    await waitFor(() => expect(within(table()).getByText("28 (9)")).toBeInTheDocument());
    // Row names in display order (the header row is first).
    const order = () =>
      within(table())
        .getAllByRole("row")
        .slice(1)
        .map((item) => item.textContent ?? "");
    const peers = within(table()).getByRole("columnheader", { name: /Peers/ });

    fireEvent.click(within(peers).getByRole("button"));
    expect(peers).toHaveAttribute("aria-sort", "descending");
    await waitFor(() => expect(order()[0]).toMatch(/^Synthetic channel A/));
    expect(order()[2]).toMatch(/^demo-broadcast/);

    fireEvent.click(within(peers).getByRole("button"));
    expect(peers).toHaveAttribute("aria-sort", "ascending");
    await waitFor(() => expect(order()[0]).toMatch(/^demo-broadcast/));
    // Nothing was picked, so the detail follows the first row in the new order.
    expect(
      within(screen.getByRole("region", { name: "Stream detail" })).getByRole("heading", {
        level: 2,
      }),
    ).toHaveTextContent("demo-broadcast");
    expect(JSON.parse(localStorage.getItem("outpace-dash:streams-sort") ?? "null")).toEqual({
      column: "peers",
      direction: "asc",
    });
  });

  it("shows the selected stream's overview with its typed failure, and its viewers", async () => {
    stubApi();
    renderApp("/overview?engine=nas");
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
    renderApp("/overview?engine=home");
    const buttons = await within(
      await screen.findByRole("table", { name: "Activity" }),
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
    renderApp("/overview?engine=nas");
    const kill = await within(await screen.findByRole("table", { name: "Activity" })).findByRole(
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
    renderApp("/overview?engine=nas");
    fireEvent.click(
      await within(await screen.findByRole("table", { name: "Activity" })).findByRole("button", {
        name: "Kill Synthetic channel A",
      }),
    );
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Kill stream" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("stream cleanup failed");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("shows an empty state when nothing is active", async () => {
    stubApi({
      engine: (_method, url) =>
        url.endsWith("/streams")
          ? Response.json({ streams: [] })
          : url.endsWith("/broadcasts")
            ? Response.json({ broadcasts: [] })
            : undefined,
    });
    renderApp("/overview?engine=home");
    expect(await screen.findByText("Nothing active")).toBeInTheDocument();
  });

  it("shows traffic KPIs split by kind from the engine's totals", async () => {
    stubApi();
    renderApp("/overview?engine=home");
    await waitFor(() =>
      expect(total("download").querySelector("[data-total-detail]")).toHaveTextContent(
        /^swarm .+ingest 765 KB\/s$/,
      ),
    );
    expect(total("upload").querySelector("[data-total-detail]")).toHaveTextContent(
      /^relay 730 KB\/sbroadcast 810 KB\/sseeding /,
    );
    expect(total("download")).not.toHaveTextContent("sum of rows");
  });

  it("labels KPIs summed from the rows on an engine without traffic totals", async () => {
    stubApi();
    renderApp("/overview?engine=nas");
    await waitFor(() => expect(total("download")).toHaveTextContent("sum of rows"));
    expect(total("upload")).toHaveTextContent("sum of rows");
    expect(total("download")).toHaveAttribute(
      "title",
      expect.stringContaining("does not report traffic totals"),
    );
  });

  it("lists active broadcasts beside played streams, filtered by kind", async () => {
    stubApi();
    renderApp("/overview?engine=home");
    const row = await within(await screen.findByRole("table", { name: "Activity" })).findByRole(
      "button",
      { name: /^my-channel/ },
    );
    // Idle broadcasts nobody fetches stay on the Broadcasts page.
    expect(within(table()).queryByRole("button", { name: /^studio\.test_2/ })).toBeNull();
    const kinds = screen.getByRole("group", { name: "Filter by kind" });
    fireEvent.click(within(kinds).getByRole("button", { name: /^Broadcasts/ }));
    await waitFor(() =>
      expect(within(table()).queryByRole("button", { name: /^Synthetic channel A/ })).toBeNull(),
    );
    expect(localStorage.getItem("outpace-dash:overview-kind")).toBe("broadcast");
    expect(within(table()).getByRole("button", { name: /^my-channel/ })).toBeInTheDocument();

    fireEvent.click(within(table()).getByRole("button", { name: /^my-channel/ }));
    expect(row).toBeTruthy();
    const detail = screen.getByRole("region", { name: "Broadcast detail" });
    expect(within(detail).getByRole("heading", { level: 2 })).toHaveTextContent("my-channel");
    expect(within(detail).getByRole("link", { name: /Manage in Broadcasts/ })).toHaveAttribute(
      "href",
      expect.stringMatching(/^\/broadcasts/),
    );
    const peersTab = within(detail).getByRole("tab", { name: /Served peers/ });
    fireEvent.mouseDown(peersTab);
    fireEvent.click(peersTab);
    expect(await within(detail).findByRole("table", { name: "Served peers" })).toBeInTheDocument();
  });

  it("links Play to the player for that stream on its engine", async () => {
    stubApi();
    renderApp("/overview");
    const plays = await within(
      await screen.findByRole("table", { name: "Activity" }),
    ).findAllByRole("link", { name: "Play Synthetic channel A" });
    const hrefs = plays.map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual([`/watch?engine=home&network=ace&id=${ENCODED}`]);
  });

  it("hides Cast on an engine with casting off", async () => {
    stubApi();
    renderApp("/overview?engine=nas");
    await within(await screen.findByRole("table", { name: "Activity" })).findByRole("link", {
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
    renderApp("/overview?engine=home");
    fireEvent.click(
      await within(await screen.findByRole("table", { name: "Activity" })).findByRole("button", {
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
    renderApp("/overview?engine=home");
    fireEvent.click(
      await within(await screen.findByRole("table", { name: "Activity" })).findByRole("button", {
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
    renderApp("/overview?engine=home");
    fireEvent.click(
      await within(await screen.findByRole("table", { name: "Activity" })).findByRole("button", {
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
    renderApp("/overview?engine=nas");
    const cards = await screen.findByRole("list", { name: "Activity" });
    fireEvent.click(within(cards).getByRole("button", { name: /^Synthetic channel A/ }));
    const sheet = await screen.findByRole("dialog", { name: "Stream detail" });
    expect(within(sheet).getByRole("button", { name: "Kill" })).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "Play" })).toHaveAttribute(
      "href",
      `/watch?engine=nas&network=ace&id=${ENCODED}`,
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
    renderApp("/overview?engine=home");
    const cards = await screen.findByRole("list", { name: "Activity" });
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
      renderApp("/overview");
      await waitFor(() => expect(within(table()).getByText("28 (9)")).toBeInTheDocument());
      await waitFor(() => expect(total("peers")).toHaveTextContent("34"));
      const calls = (path: string) => fetchMock.mock.calls.filter(([url]) => url === path).length;

      homeDown = true;
      await act(() => vi.advanceTimersByTimeAsync(3_100));
      // One failed poll: rows stay, dimmed, and their old statuses leave the totals.
      await waitFor(() =>
        expect(screen.getByText("Home server is not answering")).toBeInTheDocument(),
      );
      // Every row, played streams and active broadcasts alike.
      const body = within(table()).getAllByRole("row").slice(1);
      expect(body.length).toBeGreaterThan(3);
      expect(document.querySelectorAll('tr[data-stale="true"]').length).toBe(body.length);
      expect(screen.getByText(/last known streams are shown dimmed/)).toBeInTheDocument();

      // Backoff: no list poll at the normal interval, and no /engine poll while failing.
      const lists = calls("/e/home/streams");
      const summaries = calls("/e/home/engine");
      await act(() => vi.advanceTimersByTimeAsync(6_000));
      expect(calls("/e/home/streams")).toBe(lists);
      expect(calls("/e/home/engine")).toBe(summaries);

      // The retry at 15 s fails too: the rows are dropped.
      await act(() => vi.advanceTimersByTimeAsync(9_500));
      expect(calls("/e/home/streams")).toBe(lists + 1);
      await waitFor(() => expect(screen.queryByText("28 (9)")).toBeNull());
      expect(document.querySelector('[data-engine-error="home"]')).toHaveTextContent(
        "Its streams are missing from this view",
      );
    });

    it("marks a failing engine's broadcasts stale, out of the KPIs, then drops them", async () => {
      let homeDown = false;
      const fetchMock = stubApi({
        engine: (_method, url) =>
          homeDown && url.startsWith("/e/home/")
            ? Response.json(
                { error: { code: "engine_unreachable", message: "connection reset" } },
                { status: 502 },
              )
            : url === "/e/home/streams"
              ? Response.json({ streams: [] })
              : undefined,
      });
      renderApp("/overview?engine=home");
      await within(await screen.findByRole("table", { name: "Activity" })).findByRole("button", {
        name: /^my-channel/,
      });
      await waitFor(() => expect(total("download")).toHaveTextContent(/^Download\d/));
      const broadcastPolls = () =>
        fetchMock.mock.calls.filter(([url]) => url === "/e/home/broadcasts").length;

      homeDown = true;
      await act(() => vi.advanceTimersByTimeAsync(3_100));
      await waitFor(() =>
        expect(screen.getByText("Home server is not answering")).toBeInTheDocument(),
      );
      // One failed check: the broadcast stays, dimmed, and its ingest leaves the Download tile.
      const row = within(table())
        .getByRole("button", { name: /^my-channel/ })
        .closest("tr");
      expect(row).toHaveAttribute("data-stale", "true");
      expect(total("download")).toHaveTextContent(/^Download–/);
      expect(total("upload")).toHaveTextContent(/^Upload–/);
      expect(screen.getByText(/last known streams are shown dimmed/)).toBeInTheDocument();
      // Broadcasts are not polled while the engine fails.
      const polls = broadcastPolls();
      await act(() => vi.advanceTimersByTimeAsync(6_000));
      expect(broadcastPolls()).toBe(polls);

      // The retry at 15 s fails too: the broadcast is dropped.
      await act(() => vi.advanceTimersByTimeAsync(9_500));
      await waitFor(() => expect(screen.queryByText("my-channel")).toBeNull());
      expect(screen.queryByRole("table", { name: "Activity" })).toBeNull();
      expect(document.querySelector('[data-engine-error="home"]')).toHaveTextContent(
        "Its streams are missing from this view",
      );
      expect(total("download")).toHaveTextContent(/^Download–/);
    });

    it("never polls broadcasts on an engine that reports broadcasting off", async () => {
      const fetchMock = stubApi({
        engine: (method, url) => {
          if (url !== "/e/home/engine") return undefined;
          const answer = mockAnswer(method, url);
          const body = answer?.body as { features?: Record<string, unknown> };
          return Response.json({ ...body, features: { ...body.features, broadcasts: false } });
        },
      });
      renderApp("/overview?engine=home");
      await waitFor(() => expect(within(table()).getByText("28 (9)")).toBeInTheDocument());
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(fetchMock.mock.calls.filter(([url]) => url === "/e/home/broadcasts")).toHaveLength(0);
      expect(within(table()).queryByRole("button", { name: /^my-channel/ })).toBeNull();
    });

    it("stops polling broadcasts after a bare 404 from an older engine", async () => {
      const fetchMock = stubApi({
        engine: (_method, url) =>
          url === "/e/home/broadcasts" ? new Response("not found", { status: 404 }) : undefined,
      });
      renderApp("/overview?engine=home");
      await waitFor(() => expect(within(table()).getByText("28 (9)")).toBeInTheDocument());
      const polls = () =>
        fetchMock.mock.calls.filter(([url]) => url === "/e/home/broadcasts").length;
      await waitFor(() => expect(polls()).toBe(1));
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(polls()).toBe(1);
      expect(within(table()).queryByRole("button", { name: /^my-channel/ })).toBeNull();
    });

    it("polls the default-selected stream every 2 seconds and the others every 3", async () => {
      const fetchMock = stubApi();
      renderApp("/overview?engine=home");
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
    renderApp("/overview?engine=home");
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
    renderApp("/overview?engine=home");
    const kill = await within(await screen.findByRole("table", { name: "Activity" })).findByRole(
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
    renderApp("/overview?engine=home");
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
    renderApp("/overview?engine=nas");
    const cards = await screen.findByRole("list", { name: "Activity" });
    fireEvent.click(await within(cards).findByRole("button", { name: /^Synthetic channel A/ }));
    await screen.findByRole("dialog", { name: "Stream detail" });
    gone = true;
    // The next list poll (3 s) no longer has the stream.
    await waitFor(
      () => expect(screen.queryByRole("dialog", { name: "Stream detail" })).toBeNull(),
      { timeout: 5_000 },
    );
  });
  describe("Peers tab", () => {
    function openPeers(detail: HTMLElement) {
      const tab = within(detail).getByRole("tab", { name: /Peers/ });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
    }

    it("lists every peer sorted by download rate and re-sorts by column", async () => {
      stubApi();
      renderApp("/overview?engine=home");
      const detail = await screen.findByRole("region", { name: "Stream detail" });
      openPeers(detail);
      const peers = await within(detail).findByRole("table", { name: "Peers" });
      const addresses = () =>
        within(peers)
          .getAllByRole("row")
          .slice(1)
          .map((row) => row.querySelector("td .font-mono")?.textContent);
      expect(addresses()).toHaveLength(6);
      // The broadcaster is the busiest upstream; the newcomer without a rate yet is last.
      expect(addresses()[0]).toBe("203.0.113.200:9910");
      expect(within(peers).getByRole("columnheader", { name: "Down" })).toHaveAttribute(
        "aria-sort",
        "descending",
      );
      const first = within(peers).getAllByRole("row")[1] as HTMLElement;
      expect(first).toHaveTextContent("out · source announce");
      expect(first).toHaveTextContent("source");
      expect(first.querySelector('[data-flag="S"]')).not.toBeNull();
      expect(first).toHaveTextContent(/\d+(\.\d)? MB\/s/);
      expect(first).toHaveTextContent("100%");

      fireEvent.click(within(peers).getByRole("button", { name: "Peer" }));
      expect(addresses()).toEqual([
        "192.0.2.14:8621",
        "192.0.2.77:8621",
        "198.51.100.7:8621",
        "198.51.100.42:51413",
        "203.0.113.9:8621",
        "203.0.113.200:9910",
      ]);
      // The phone cards list the same peers.
      expect(
        within(within(detail).getByRole("list", { name: "Peers" })).getAllByRole("listitem"),
      ).toHaveLength(6);
    });

    it("renders private peer mode without addresses", async () => {
      stubApi();
      renderApp("/overview?engine=nas");
      fireEvent.click(
        await within(await screen.findByRole("table", { name: "Activity" })).findByRole("button", {
          name: /^Synthetic channel C/,
        }),
      );
      const detail = screen.getByRole("region", { name: "Stream detail" });
      openPeers(detail);
      const peers = await within(detail).findByRole("table", { name: "Peers" });
      expect(within(peers).getAllByText("hidden")).toHaveLength(3);
      expect(within(detail).getByText(/runs in private peer mode/)).toBeInTheDocument();
    });

    it("says an older engine without the route does not support peers", async () => {
      const fetchMock = stubApi({
        engine: (_method, url) =>
          url.endsWith("/peers") ? new Response(null, { status: 404 }) : undefined,
      });
      renderApp("/overview?engine=home");
      const detail = await screen.findByRole("region", { name: "Stream detail" });
      openPeers(detail);
      expect(await within(detail).findByTestId("peers-unsupported")).toHaveTextContent(
        "not supported by this engine",
      );
      const calls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/peers")).length;
      expect(calls).toBe(1);
    });

    it("shows a proxy error instead of calling it unsupported", async () => {
      stubApi({
        engine: (_method, url) =>
          url.endsWith("/peers")
            ? Response.json(
                { error: { code: "engine_unreachable", message: "connection reset" } },
                { status: 502 },
              )
            : undefined,
      });
      renderApp("/overview?engine=home");
      const detail = await screen.findByRole("region", { name: "Stream detail" });
      openPeers(detail);
      expect(await within(detail).findByText(/Peers unavailable: connection reset/)).toBeVisible();
    });

    describe("polling", () => {
      beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it("reads a bare 404 from a stream that just stopped as ended, not unsupported", async () => {
        let peersCalls = 0;
        let statusGone = false;
        const fetchMock = stubApi({
          engine: (_method, url) => {
            if (url.endsWith("/peers")) {
              peersCalls += 1;
              if (peersCalls === 1) {
                // The stream stops: its next status read is a 404 as well.
                statusGone = true;
                return new Response(null, { status: 404 });
              }
              return undefined;
            }
            if (statusGone && url.endsWith("/status")) {
              statusGone = false;
              return new Response(null, { status: 404 });
            }
            return undefined;
          },
        });
        renderApp("/overview?engine=home");
        const detail = await screen.findByRole("region", { name: "Stream detail" });
        openPeers(detail);
        expect(await within(detail).findByText("This stream has ended.")).toBeVisible();
        expect(within(detail).queryByTestId("peers-unsupported")).toBeNull();
        // Still polled at the list's pace: the stream came back, so its peers show.
        await act(() => vi.advanceTimersByTimeAsync(3_100));
        expect(await within(detail).findByRole("table", { name: "Peers" })).toBeInTheDocument();
        expect(within(detail).queryByTestId("peers-unsupported")).toBeNull();
        expect(
          fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/peers")).length,
        ).toBeGreaterThanOrEqual(2);
      });

      it("polls peers every 2 seconds only while the tab is selected", async () => {
        const fetchMock = stubApi();
        renderApp("/overview?engine=home");
        const detail = await screen.findByRole("region", { name: "Stream detail" });
        const count = () =>
          fetchMock.mock.calls.filter(([url]) => url === `/e/home/streams/ace/${ENCODED}/peers`)
            .length;
        await act(() => vi.advanceTimersByTimeAsync(2_100));
        expect(count()).toBe(0);

        openPeers(detail);
        await within(detail).findByRole("table", { name: "Peers" });
        const opened = count();
        expect(opened).toBe(1);
        await act(() => vi.advanceTimersByTimeAsync(2_100));
        expect(count()).toBe(opened + 1);

        const overview = within(detail).getByRole("tab", { name: "Overview" });
        fireEvent.mouseDown(overview);
        fireEvent.click(overview);
        const closed = count();
        await act(() => vi.advanceTimersByTimeAsync(4_200));
        expect(count()).toBe(closed);
      });
    });
  });
  describe("Pieces and Log tabs", () => {
    function openTab(detail: HTMLElement, name: RegExp) {
      const tab = within(detail).getByRole("tab", { name });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
    }

    it("draws the piece window with a legend and a text summary", async () => {
      stubApi();
      renderApp("/overview?engine=home");
      const detail = await screen.findByRole("region", { name: "Stream detail" });
      openTab(detail, /Pieces/);
      const strip = await within(detail).findByTestId("piece-strip");
      expect(strip).toHaveAccessibleDescription(/^Pieces \d+ to \d+: 16 played, /);
      for (const part of [
        /2 evicted\./,
        /Delivered \d+\./,
        /Request head \d+\./,
        /Peers advertise \d+ to \d+\./,
        /\d+ in flight, \d+ from 2 or more peers, \d+ unassigned\./,
        /Snapshot \d+ ms old\./,
      ]) {
        expect(strip).toHaveAccessibleDescription(part);
      }
      expect(strip.querySelectorAll("[data-state]")).toHaveLength(112);
      expect(strip.querySelectorAll('[data-state="evicted"]')).toHaveLength(2);
      // One tab stop, on the playback position; arrows move it and the readout follows.
      const pos = strip.querySelector("[data-pos]") as HTMLElement;
      expect(
        within(strip)
          .getAllByRole("button")
          .filter((b) => b.tabIndex === 0),
      ).toEqual([pos]);
      expect(pos).toHaveAccessibleName(/^Piece \d+: held \(playback position\)$/);
      act(() => pos.focus());
      fireEvent.keyDown(pos, { key: "ArrowLeft" });
      const readout = within(detail).getByTestId("piece-readout");
      expect(readout).toHaveTextContent(/^Piece \d+: played$/);
      expect(document.activeElement).toHaveAttribute("data-state", "played");
      fireEvent.click(within(strip).getAllByRole("button").at(-1) as HTMLElement);
      expect(readout).toHaveTextContent(/: (missing|requested|held)/);
      const legend = within(detail).getByRole("list", { name: "Piece states" });
      expect(legend).toHaveTextContent("played16");
      expect(within(detail).getByText("Playback position")).toBeInTheDocument();
    });

    it("says a starting stream has no piece window yet", async () => {
      stubApi({
        engine: (_method, url) =>
          url.endsWith("/pieces")
            ? Response.json({ network: "ace", id: ID, window: null })
            : undefined,
      });
      renderApp("/overview?engine=home");
      const detail = await screen.findByRole("region", { name: "Stream detail" });
      openTab(detail, /Pieces/);
      expect(await within(detail).findByText(/No piece window yet/)).toBeVisible();
    });

    it("says an older engine has neither route", async () => {
      stubApi({
        engine: (_method, url) =>
          /\/(pieces|log)(\?|$)/.test(url) ? new Response(null, { status: 404 }) : undefined,
      });
      renderApp("/overview?engine=home");
      const detail = await screen.findByRole("region", { name: "Stream detail" });
      openTab(detail, /Pieces/);
      expect(await within(detail).findByTestId("pieces-unsupported")).toHaveTextContent(
        "Not available on this engine version",
      );
      openTab(detail, /Log/);
      expect(await within(detail).findByTestId("log-unsupported")).toHaveTextContent(
        "Not available on this engine version",
      );
    });

    it("lists the log newest first, with filters", async () => {
      stubApi();
      renderApp("/overview?engine=home");
      const detail = await screen.findByRole("region", { name: "Stream detail" });
      openTab(detail, /Log/);
      const list = await within(detail).findByRole("list", { name: "Stream log" });
      const rows = () => within(list).getAllByRole("listitem");
      const seqs = rows().map((row) => Number(row.dataset.seq));
      expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
      // The mock adds peer events as time passes; its newest history entry is a reconnect.
      const reconnect = rows().find((row) => row.dataset.type === "upstream_reconnect");
      expect(reconnect).toHaveTextContent("Reconnect");
      expect(reconnect).toHaveTextContent("2 reconnects, 3 in total");
      expect(reconnect).toHaveTextContent(/\dm ago/);
      expect(rows().at(-1)).toHaveTextContent("Session started");
      expect(within(list).getAllByText("192.0.2.14:8621").length).toBeGreaterThan(0);

      fireEvent.click(within(detail).getByRole("button", { name: /^Peers/ }));
      expect(within(detail).getByRole("button", { name: /^Peers/ })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      expect(rows().some((row) => row.dataset.type?.startsWith("peer"))).toBe(false);
      fireEvent.click(within(detail).getByRole("button", { name: /^All/ }));
      expect(rows().some((row) => row.dataset.type?.startsWith("peer"))).toBe(true);
    });

    it("hides peer addresses in private peer mode", async () => {
      stubApi();
      renderApp("/overview?engine=nas");
      fireEvent.click(
        await within(await screen.findByRole("table", { name: "Activity" })).findByRole("button", {
          name: /^Synthetic channel C/,
        }),
      );
      const detail = screen.getByRole("region", { name: "Stream detail" });
      openTab(detail, /Log/);
      const list = await within(detail).findByRole("list", { name: "Stream log" });
      expect(within(list).getAllByText("address hidden").length).toBeGreaterThan(0);
      expect(within(list).queryByText(/192\.0\.2\./)).toBeNull();
    });

    describe("polling", () => {
      beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it("reads the log incrementally and starts over after an engine restart", async () => {
        let call = 0;
        const fetchMock = stubApi({
          engine: (_method, url) => {
            if (!url.includes("/log")) return undefined;
            call += 1;
            const at = Date.now();
            const body = (last: number, entries: unknown[]) =>
              Response.json({ running: true, last_seq: last, truncated: false, entries });
            if (call === 1) {
              return body(41, [
                { seq: 40, at_ms: at, type: "stream_started" },
                { seq: 41, at_ms: at, type: "stream_stalled", idle_ms: 10_400 },
              ]);
            }
            if (call === 2) return body(42, [{ seq: 42, at_ms: at, type: "stream_recovered" }]);
            // The engine restarted: since=42 reads as 0 and the whole, new log comes back.
            return body(1, [{ seq: 1, at_ms: at, type: "stream_started" }]);
          },
        });
        renderApp("/overview?engine=home");
        const detail = await screen.findByRole("region", { name: "Stream detail" });
        openTab(detail, /Log/);
        const list = await within(detail).findByRole("list", { name: "Stream log" });
        expect(within(list).getAllByRole("listitem")).toHaveLength(2);

        await act(() => vi.advanceTimersByTimeAsync(2_100));
        await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(3));
        expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Recovered");

        await act(() => vi.advanceTimersByTimeAsync(2_100));
        await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(1));

        const urls = fetchMock.mock.calls
          .map(([url]) => String(url))
          .filter((url) => url.includes("/log"));
        expect(urls[0]).toBe(`/e/home/streams/ace/${ENCODED}/log`);
        expect(urls[1]).toBe(`/e/home/streams/ace/${ENCODED}/log?since=41`);
        expect(urls[2]).toBe(`/e/home/streams/ace/${ENCODED}/log?since=42`);
      });

      it("backs off after failed piece polls", async () => {
        let failing = false;
        const fetchMock = stubApi({
          engine: (_method, url) =>
            failing && url.endsWith("/pieces")
              ? Response.json(
                  { error: { code: "engine_unreachable", message: "connection reset" } },
                  { status: 502 },
                )
              : undefined,
        });
        renderApp("/overview?engine=home");
        const detail = await screen.findByRole("region", { name: "Stream detail" });
        openTab(detail, /Pieces/);
        await within(detail).findByTestId("piece-strip");
        failing = true;
        const count = () =>
          fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/pieces")).length;
        await act(() => vi.advanceTimersByTimeAsync(2_100));
        expect(
          await within(detail).findByText(/Last refresh failed: connection reset/),
        ).toBeVisible();
        const afterFirst = count();
        // One failure: the next poll waits 4 s, not 2 s.
        await act(() => vi.advanceTimersByTimeAsync(2_500));
        expect(count()).toBe(afterFirst);
        await act(() => vi.advanceTimersByTimeAsync(2_000));
        expect(count()).toBe(afterFirst + 1);
      });
    });
  });
});
