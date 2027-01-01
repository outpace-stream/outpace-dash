import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderApp, stubApi } from "@/test/render";

/** jsdom has no Media Source Extensions; a native-HLS answer gives the player a path to run. */
function nativeHlsVideo() {
  vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("maybe");
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
}

async function search(text: string) {
  const box = await screen.findByRole("searchbox", { name: "Search stream names" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  return screen.findAllByTestId("search-result");
}

describe("Search page", () => {
  beforeEach(() => {
    window.localStorage.clear();
    nativeHlsVideo();
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is its own section with a heading", async () => {
    stubApi();
    renderApp("/search?engine=home");
    expect(await screen.findByRole("heading", { name: "Search", level: 1 })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(within(nav).getByRole("link", { name: "Search" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("watches a result on the Now playing page, keeping the engine", async () => {
    stubApi();
    const { router } = renderApp("/search?engine=home");
    const results = await search("synthetic");
    fireEvent.click(
      within(results[0] as HTMLElement).getByRole("button", { name: /^Watch in browser/ }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/watch"));
    expect(router.state.location.search).toEqual({ engine: "home" });
    await screen.findByTestId("player");
    expect(screen.getByTestId("watch-title")).toHaveTextContent("Synthetic Demo Channel 1");
    expect(screen.getByTestId("now-playing")).toHaveTextContent("Synthetic Demo Channel 1");
  });

  it("follows a headless start on the page", async () => {
    stubApi();
    const { router } = renderApp("/search?engine=home");
    const results = await search("synthetic");
    await act(async () => {
      fireEvent.click(
        within(results[0] as HTMLElement).getByRole("button", { name: /^Start headless/ }),
      );
    });
    expect(await screen.findByTestId("start-panel")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/search");
  });

  it("labels every result with its source and loads more", async () => {
    stubApi();
    renderApp("/search?engine=home");
    const results = await search("synthetic");
    const sources = (rows: HTMLElement[]) =>
      rows.map((row) => within(row).getByTestId("result-source").textContent);
    expect(sources(results)).toEqual(["AceStream", "Synthetic index", "AceStream", "AceStream"]);
    expect(results[1]).toHaveTextContent("tvbus/");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await waitFor(() => expect(screen.getAllByTestId("search-result")).toHaveLength(5));
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("searches only the chosen sources and remembers the choice", async () => {
    const fetchMock = stubApi();
    renderApp("/search?engine=home");
    const ace = await screen.findByRole("checkbox", { name: "AceStream" });
    const other = screen.getByRole("checkbox", { name: "Synthetic index" });
    expect(ace).toBeChecked();
    expect(other).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Spare index (off)" })).toBeDisabled();
    fireEvent.click(ace);
    // The last one cannot be cleared.
    expect(other).toBeDisabled();
    expect(await search("synthetic")).toHaveLength(1);
    const asked = fetchMock.mock.calls.map(([url]) => String(url));
    expect(
      asked.some((url) => url.includes("sources=synthetic&") || url.endsWith("sources=synthetic")),
    ).toBe(true);
    cleanup();
    renderApp("/search?engine=home");
    expect(await screen.findByRole("checkbox", { name: "AceStream" })).not.toBeChecked();
  });

  it("shows a failing source next to the results of the others", async () => {
    stubApi();
    renderApp("/search?engine=home");
    expect(await search("cooldown")).toHaveLength(3);
    expect(screen.getByRole("alert")).toHaveTextContent(
      /^Synthetic index: Cooling down.*Try again in \d+ s\.$/,
    );
    expect(screen.getByRole("button", { name: "Search" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Load more" })).toBeDisabled();
  });

  it("still loads more after a page with no streams", async () => {
    stubApi({
      engine: (_method, url) => {
        if (!url.includes("/search/streams")) return undefined;
        const last = url.includes("cursor=next");
        const item = {
          source: "acestream",
          network: "ace",
          id: "ih:0123456789abcdef0123456789abcdef01234567",
          name: "Second page",
        };
        return Response.json({
          results: last ? [item] : [],
          sources: [{ id: "acestream", name: "AceStream", more: !last }],
          next: last ? null : "next",
        });
      },
    });
    renderApp("/search?engine=home");
    fireEvent.change(await screen.findByRole("searchbox", { name: "Search stream names" }), {
      target: { value: "synthetic" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("No streams on this page.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByTestId("search-result")).toHaveTextContent("Second page");
  });

  it("keeps the picker and works on an engine with only the old route", async () => {
    stubApi({
      engine: (_method, url) => {
        if (url.includes("/search/")) return new Response("", { status: 404 });
        if (!url.includes("/search?")) return undefined;
        const infohash = "0123456789abcdef0123456789abcdef01234567";
        return Response.json({
          result: { total: 1, results: [{ name: "Old", items: [{ infohash, name: "Old" }] }] },
          error: null,
        });
      },
    });
    renderApp("/search?engine=home");
    expect(await screen.findByRole("checkbox", { name: "AceStream" })).toBeChecked();
    const results = await search("synthetic");
    expect(results).toHaveLength(1);
    expect(results[0]).toHaveTextContent("AceStream");
  });

  it("says why on an engine with search off", async () => {
    stubApi();
    renderApp("/search?engine=nas");
    expect(await screen.findByTestId("search-off")).toHaveTextContent(
      "OUTPACE_COMPAT_ACESTREAM_SERVICES=1",
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("is gone from the Play page", async () => {
    stubApi();
    renderApp("/play?engine=home");
    await screen.findByRole("textbox", { name: "Stream" });
    expect(screen.queryByRole("tab", { name: "Search" })).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
  });
});
