import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

    await waitFor(() => expect(total("download")).toHaveTextContent("3.3 MB/s"));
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
    await waitFor(() => expect(within(detail).getByText("no_peers")).toBeInTheDocument());
    expect(within(detail).getByText(/no peer is sharing this stream/)).toBeInTheDocument();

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

  it("marks Play and Cast as coming soon", async () => {
    stubApi();
    renderApp("/streams?engine=nas");
    const play = await within(await screen.findByRole("table", { name: "Streams" })).findByRole(
      "button",
      { name: "Play Synthetic channel A (coming soon)" },
    );
    expect(play).toHaveAttribute("aria-disabled", "true");
    expect(play).toHaveAttribute("title", "Coming soon");
  });

  it("opens the stream sheet from a card", async () => {
    stubApi();
    renderApp("/streams?engine=nas");
    const cards = await screen.findByRole("list", { name: "Streams" });
    fireEvent.click(within(cards).getByRole("button", { name: /^Synthetic channel A/ }));
    const sheet = await screen.findByRole("dialog", { name: "Stream detail" });
    expect(within(sheet).getByRole("button", { name: "Kill" })).toBeInTheDocument();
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

    it("drops a failing engine's rows and shows its banner, keeping the others", async () => {
      let nasDown = false;
      stubApi({
        engine: (_method, url) =>
          nasDown && url.startsWith("/e/nas/")
            ? Response.json(
                { error: { code: "engine_unreachable", message: "connection reset" } },
                { status: 502 },
              )
            : undefined,
      });
      renderApp("/streams");
      await waitFor(() => expect(within(table()).getByText("NAS")).toBeInTheDocument());
      nasDown = true;
      await act(() => vi.advanceTimersByTimeAsync(3_100));
      await waitFor(() => expect(within(table()).queryByText("NAS")).toBeNull());
      expect(screen.getByText("NAS is not answering")).toBeInTheDocument();
      expect(within(table()).getByText("28 (9)")).toBeInTheDocument();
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
});
