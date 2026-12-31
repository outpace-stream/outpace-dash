import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SCOPE_KEY } from "@/lib/scope";
import { SIDEBAR_KEY } from "@/lib/sidebar";
import { THEME_KEY } from "@/lib/theme";
import { mockEnginesLong } from "@/mock/engines";
import { renderApp, stubApi } from "@/test/render";

/** The engine switcher's trigger; both the sidebar and the phone top bar render one. */
function switcher() {
  // jsdom applies no media queries, so both are in the document.
  const [trigger] = screen.getAllByRole("button", { name: /^Engine:/ });
  if (!trigger) throw new Error("no engine switcher");
  return trigger;
}

/** Waits until the switcher shows `name` as the selected engine. */
async function expectEngine(name: string) {
  await waitFor(() => expect(switcher()).toHaveAccessibleName(new RegExp(`^Engine: ${name},`)));
}

function openSwitcher() {
  const trigger = switcher();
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

  it("redirects / to the overview section with placeholder totals", async () => {
    stubApi();
    const { router } = renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/overview"));
    expect(await screen.findByRole("heading", { name: "Overview" })).toBeInTheDocument();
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
    await expectEngine("Home server");
    const menu = openSwitcher();
    const items = within(menu).getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "ReachableHome serverv1.5.0",
      "ReachableNASv1.4.2",
      "UnreachableOffice laptopunreachable",
    ]);
    expect(items[0]).toHaveAttribute("aria-checked", "true");
  });

  it("shows the first reachable engine when nothing selects one", async () => {
    stubApi({
      engines: () =>
        Response.json({
          engines: [
            { id: "off", name: "Off", public_url: "http://off:6878", reachable: false },
            { id: "on", name: "On", public_url: "http://on:6878", reachable: true },
          ],
        }),
    });
    const { router } = renderApp();
    await expectEngine("On");
    expect(router.state.location.search).toEqual({});
    expect(window.localStorage.getItem(SCOPE_KEY)).toBeNull();
  });

  it("selects one engine, keeps it across sections and saves it", async () => {
    stubApi();
    const { router } = renderApp();
    await expectEngine("Home server");
    fireEvent.click(within(openSwitcher()).getByRole("menuitemradio", { name: /NAS/ }));

    await waitFor(() => expect(router.state.location.search).toEqual({ engine: "nas" }));
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("nas");
    await expectEngine("NAS");

    const nav = screen.getByRole("navigation", { name: "Sections" });
    fireEvent.click(within(nav).getByRole("link", { name: "Engine" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/engine"));
    expect(router.state.location.search).toEqual({ engine: "nas" });
    expect(within(nav).getByRole("link", { name: "Engine" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    fireEvent.click(within(openSwitcher()).getByRole("menuitemradio", { name: /Home server/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({ engine: "home" }));
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("home");
  });

  it("restores the saved engine when the URL has none", async () => {
    window.localStorage.setItem(SCOPE_KEY, "home");
    stubApi();
    const { router } = renderApp("/play");
    expect(router.state.location.search).toEqual({ engine: "home" });
    await expectEngine("Home server");
  });

  it("keeps the saved engine when opening the bare root URL", async () => {
    window.localStorage.setItem(SCOPE_KEY, "home");
    stubApi();
    const { router } = renderApp("/");
    await waitFor(() => expect(router.state.location.pathname).toBe("/overview"));
    expect(router.state.location.search).toEqual({ engine: "home" });
    await expectEngine("Home server");
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("home");
  });

  it("lets the URL win over the saved engine", async () => {
    window.localStorage.setItem(SCOPE_KEY, "home");
    stubApi();
    const { router } = renderApp("/overview?engine=nas");
    expect(router.state.location.search).toEqual({ engine: "nas" });
  });

  it("falls back to the first reachable engine for an unknown engine id", async () => {
    stubApi();
    const { router } = renderApp("/overview?engine=gone");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await expectEngine("Home server");
    expect(window.localStorage.getItem(SCOPE_KEY)).toBeNull();
  });

  it("handles digits-only engine ids in the URL, the switcher and the saved scope", async () => {
    stubApi({ engines: () => Response.json(mockEnginesLong) });
    const first = renderApp("/overview?engine=2");
    await expectEngine("Second engine");
    expect(first.router.state.location.search).toEqual({ engine: "2" });
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("2");

    fireEvent.click(within(openSwitcher()).getByRole("menuitemradio", { name: /Second engine/ }));
    await waitFor(() => expect(first.router.state.location.href).toBe("/overview?engine=2"));
    first.unmount();

    const second = renderApp("/play");
    expect(second.router.state.location.href).toBe("/play?engine=2");
    await expectEngine("Second engine");
  });

  it("restores the saved engine over an invalid engine param", async () => {
    window.localStorage.setItem(SCOPE_KEY, "nas");
    stubApi();
    for (const url of ["/overview?engine=NAS.lan", "/overview?engine="]) {
      const view = renderApp(url);
      expect(view.router.state.location.search).toEqual({ engine: "nas" });
      view.unmount();
    }
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("nas");
  });

  it("does not save the fallback when an engine is missing from the list", async () => {
    window.localStorage.setItem(SCOPE_KEY, "gone");
    stubApi();
    const { router } = renderApp("/overview");
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(window.localStorage.getItem(SCOPE_KEY)).toBe("gone");
  });

  it("ignores engine params that are not engine ids", async () => {
    stubApi();
    const { router } = renderApp("/overview?engine=nas.lan");
    await expectEngine("Home server");
    expect(router.state.location.search).toEqual({});
  });

  it("groups the sections into System, Watch and Broadcast & seed, in that order", async () => {
    stubApi();
    renderApp("/overview?engine=home");
    const nav = await screen.findByRole("navigation", { name: "Sections" });
    const lists = within(nav).getAllByRole("list");
    expect(lists.map((list) => list.getAttribute("aria-labelledby"))).toEqual([
      "nav-sections-system",
      "nav-sections-watch",
      "nav-sections-broadcast",
    ]);
    const group = (name: string) =>
      within(within(nav).getByRole("list", { name }))
        .getAllByRole("listitem")
        .map((item) => item.textContent);
    expect(group("System")).toEqual(["Overview", "Engine", "Settings"]);
    expect(group("Watch")).toEqual(["Play", "Search", "Lists", "Cast devices", "Origin HLS"]);
    expect(group("Broadcast & seed")).toEqual(["Broadcasts", "Support sources"]);
  });

  it("collapses the sidebar to an icon rail, keeps the names and remembers it", async () => {
    stubApi();
    const view = renderApp("/overview?engine=home");
    const toggle = await screen.findByRole("button", { name: "Collapse sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    const expand = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(window.localStorage.getItem(SIDEBAR_KEY)).toBe("collapsed");
    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(within(nav).getByRole("link", { name: "Overview" })).toBeInTheDocument();
    expect(within(nav).getByRole("list", { name: "System" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Theme: / })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Engine: Home server,/ }).length).toBeGreaterThan(
      0,
    );
    view.unmount();
    renderApp("/overview?engine=home");
    expect(await screen.findByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  it("disables sections the selected engine reports off, and only those", async () => {
    stubApi();
    renderApp("/overview?engine=nas");
    const nav = await screen.findByRole("navigation", { name: "Sections" });
    const broadcasts = await within(nav).findByRole("button", { name: /^Broadcasts/ });
    expect(broadcasts).toHaveAttribute("aria-disabled", "true");
    expect(broadcasts).toHaveAccessibleName(/Off on NAS: broadcasting is off/);
    expect(within(nav).getByRole("button", { name: /^Cast devices/ })).toHaveAccessibleName(
      /OUTPACE_ENABLE_CAST=1/,
    );
    expect(within(nav).getByRole("button", { name: /^Search/ })).toHaveAccessibleName(
      /OUTPACE_COMPAT_ACESTREAM_SERVICES=1/,
    );
    expect(within(nav).getByRole("link", { name: "Play" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Broadcasts" })).toBeNull();
    // NAS does not report managed HLS or support sources, so those stay enabled.
    expect(within(nav).getByRole("link", { name: "Origin HLS" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "Support sources" })).toBeInTheDocument();
    // The phone tab bar disables Broadcast and Search too.
    const tabs = screen.getByRole("navigation", { name: "Tabs" });
    expect(within(tabs).getByRole("button", { name: /^Search/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(within(tabs).getByRole("button", { name: /^Broadcast/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("keeps every section enabled while an engine's flags are unknown", async () => {
    stubApi();
    renderApp("/overview?engine=office");
    const nav = await screen.findByRole("navigation", { name: "Sections" });
    await waitFor(() => expect(within(nav).getAllByRole("link")).toHaveLength(10));
    expect(nav.querySelector("[data-section-disabled]")).toBeNull();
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
    expect(await screen.findByRole("heading", { name: "Overview" })).toBeInTheDocument();
  });

  it("marks the More tab current for sections that live under it", async () => {
    stubApi();
    renderApp("/settings");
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
