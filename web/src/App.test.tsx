import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SCOPE_KEY } from "@/lib/scope";
import { THEME_KEY } from "@/lib/theme";
import { mockEnginesLong } from "@/mock/engines";
import { renderApp, stubApi } from "@/test/render";

function openSwitcher() {
  // Both the sidebar and the phone top bar render a switcher; jsdom applies no media queries.
  const [trigger] = screen.getAllByRole("button", { name: /^Engine scope:/ });
  if (!trigger) throw new Error("no engine switcher");
  fireEvent.keyDown(trigger, { key: "Enter" });
  return screen.getByRole("menu");
}

describe("App shell", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("redirects / to the streams section with placeholder totals", async () => {
    stubApi();
    const { router } = renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/streams"));
    expect(await screen.findByRole("heading", { name: "Streams" })).toBeInTheDocument();
    const totals = screen.getByRole("region", { name: "Totals" });
    for (const label of ["Download", "Upload", "Peers", "Sessions", "Viewers", "Memory"]) {
      expect(within(totals).getByText(label)).toBeInTheDocument();
    }
  });

  it("shows the server version when /healthz answers", async () => {
    stubApi();
    renderApp();
    expect(await screen.findByRole("navigation", { name: "Sections" })).toBeInTheDocument();
    const status = await screen.findAllByText("Dashboard server online (v0.1.0)");
    expect(status.length).toBeGreaterThan(0);
  });

  it("marks the server unreachable when /healthz fails", async () => {
    stubApi({ health: () => new Response("nope", { status: 503 }) });
    renderApp();
    const status = await screen.findAllByText("Dashboard server unreachable");
    expect(status.length).toBeGreaterThan(0);
  });

  it("lists engines with their status in the switcher", async () => {
    stubApi();
    renderApp();
    await screen.findAllByRole("button", { name: /3 engines · 2 reachable/ });
    const menu = openSwitcher();
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "All engines3",
      "ReachableHome serverv1.5.0",
      "ReachableNASv1.4.2",
      "UnreachableOffice laptopunreachable",
    ]);
    expect(items[0]).toHaveAttribute("aria-checked", "true");
  });

  it("scopes to one engine, keeps it across sections and saves it", async () => {
    stubApi();
    const { router } = renderApp();
    await screen.findAllByRole("button", { name: /3 engines/ });
    fireEvent.click(within(openSwitcher()).getByRole("menuitemradio", { name: /NAS/ }));

    await waitFor(() => expect(router.state.location.search).toEqual({ engine: "nas" }));
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("nas");
    expect(screen.getByTestId("scope-chip")).toHaveTextContent("NAS");

    const nav = screen.getByRole("navigation", { name: "Sections" });
    fireEvent.click(within(nav).getByRole("link", { name: "Broadcasts" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/broadcasts"));
    expect(router.state.location.search).toEqual({ engine: "nas" });
    expect(within(nav).getByRole("link", { name: "Broadcasts" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    fireEvent.click(within(openSwitcher()).getByRole("menuitemradio", { name: /All engines/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("all");
  });

  it("restores the saved engine when the URL has none", async () => {
    window.localStorage.setItem(SCOPE_KEY, "home");
    stubApi();
    const { router } = renderApp("/play");
    expect(router.state.location.search).toEqual({ engine: "home" });
    await waitFor(() => expect(screen.getByTestId("scope-chip")).toHaveTextContent("Home server"));
  });

  it("keeps the saved engine when opening the bare root URL", async () => {
    window.localStorage.setItem(SCOPE_KEY, "home");
    stubApi();
    const { router } = renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/streams"));
    expect(router.state.location.search).toEqual({ engine: "home" });
    await waitFor(() => expect(screen.getByTestId("scope-chip")).toHaveTextContent("Home server"));
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("home");
  });

  it("lets the URL win over the saved engine", async () => {
    window.localStorage.setItem(SCOPE_KEY, "home");
    stubApi();
    const { router } = renderApp("/streams?engine=nas");
    expect(router.state.location.search).toEqual({ engine: "nas" });
  });

  it("falls back to All engines for an unknown engine id", async () => {
    stubApi();
    const { router } = renderApp("/streams?engine=gone");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(window.localStorage.getItem(SCOPE_KEY)).toBeNull();
  });

  it("handles digits-only engine ids in the URL, the switcher and the saved scope", async () => {
    stubApi({ engines: () => Response.json(mockEnginesLong) });
    const first = renderApp("/streams?engine=2");
    await waitFor(() =>
      expect(screen.getByTestId("scope-chip")).toHaveTextContent("Second engine"),
    );
    expect(first.router.state.location.search).toEqual({ engine: "2" });
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("2");

    fireEvent.click(within(openSwitcher()).getByRole("menuitemradio", { name: /All engines/ }));
    await waitFor(() => expect(first.router.state.location.search).toEqual({}));
    fireEvent.click(within(openSwitcher()).getByRole("menuitemradio", { name: /Second engine/ }));
    await waitFor(() => expect(first.router.state.location.href).toBe("/streams?engine=2"));
    first.unmount();

    const second = renderApp("/play");
    expect(second.router.state.location.href).toBe("/play?engine=2");
    await waitFor(() =>
      expect(screen.getByTestId("scope-chip")).toHaveTextContent("Second engine"),
    );
  });

  it("restores the saved engine over an invalid engine param", async () => {
    window.localStorage.setItem(SCOPE_KEY, "nas");
    stubApi();
    for (const url of ["/streams?engine=NAS.lan", "/streams?engine="]) {
      const view = renderApp(url);
      expect(view.router.state.location.search).toEqual({ engine: "nas" });
      view.unmount();
    }
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("nas");
  });

  it("does not save the fallback when an engine is missing from the list", async () => {
    window.localStorage.setItem(SCOPE_KEY, "gone");
    stubApi();
    const { router } = renderApp("/streams");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("gone");
  });

  it("ignores engine params that are not engine ids", async () => {
    stubApi();
    renderApp("/streams?engine=nas.lan");
    await waitFor(() =>
      expect(screen.getByTestId("scope-chip")).toHaveTextContent("All engines (3)"),
    );
  });

  it("reports an invalid config file", async () => {
    stubApi({
      engines: () => Response.json({ engines: [], config_error: "line 3: expected a table" }),
    });
    renderApp();
    expect(await screen.findByRole("alert")).toHaveTextContent("line 3: expected a table");
  });

  it("says the engine list is unavailable when the server answers with HTML", async () => {
    stubApi({
      engines: () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }),
    });
    renderApp();
    expect(
      await screen.findAllByRole("button", { name: /engine list unavailable/ }),
    ).not.toHaveLength(0);
  });

  it("works when localStorage throws", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    stubApi();
    renderApp();
    expect(await screen.findByRole("heading", { name: "Streams" })).toBeInTheDocument();
  });

  it("marks the More tab current for sections that live under it", async () => {
    stubApi();
    renderApp("/settings/engines");
    expect(await screen.findByRole("button", { name: "More" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("switches the theme from the More sheet and saves it", async () => {
    stubApi();
    renderApp();
    const more = await screen.findByRole("button", { name: "More" });
    expect(more).not.toHaveAttribute("aria-current");
    fireEvent.click(more);
    const sheet = await screen.findByRole("dialog", { name: "More" });
    expect(within(sheet).getByRole("link", { name: "Cast devices" })).toBeInTheDocument();
    act(() => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Light" }));
    });
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(document.documentElement).not.toHaveClass("dark");
    expect(window.localStorage.getItem(THEME_KEY)).toBe("light");
  });
});
