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

  it("watches a result in the Play page's stream tab, keeping the engine", async () => {
    stubApi();
    const { router } = renderApp("/search?engine=home");
    const results = await search("synthetic");
    fireEvent.click(
      within(results[0] as HTMLElement).getByRole("button", { name: /^Watch in browser/ }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/play"));
    expect(router.state.location.search).toEqual({ engine: "home", tab: "stream" });
    await screen.findByTestId("player");
    expect(screen.getByTestId("stream-tab")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByTestId("stream-tab")).toHaveTextContent("Synthetic Demo Channel 1");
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
    expect(screen.getByRole("tab", { name: "Play" })).toHaveAttribute("aria-selected", "true");
  });
});
