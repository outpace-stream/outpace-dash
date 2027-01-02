import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockProperties } from "@/mock/properties";
import { renderApp, stubApi } from "@/test/render";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const row = (path: string) => document.querySelector(`[data-property="${path}"]`) as HTMLElement;

describe("Settings", () => {
  it("lists the engine's properties by scope, with value, source and how a change applies", async () => {
    stubApi();
    renderApp("/settings?engine=home");
    await screen.findByTestId("settings-group-stream");
    expect(screen.getByTestId("settings-snapshot")).toHaveTextContent(
      "/var/lib/outpace/outpace.toml",
    );

    const window = row("stream.hls.window_segments");
    expect(window).toHaveTextContent("12");
    expect(window.querySelector("[data-source]")).toHaveAttribute("data-source", "env");
    // The tag says what a change does on this engine, not the planned class.
    expect(window.querySelector("[data-applies]")).toHaveAttribute("data-applies", "restart");
    expect(window.querySelector("[data-applies]")).toHaveTextContent("applies on restart");
    expect(window.querySelector("[data-applies]")).toHaveAttribute(
      "title",
      "Needs restart: a change waits for the next engine start. Planned: live, new HLS packagers.",
    );
    expect(row("store.seed.max_bytes").querySelector("[data-applies]")).toHaveTextContent(
      "applies on restart",
    );
    expect(row("engine.max_sessions").querySelector("[data-applies]")).toHaveTextContent(
      "applies now",
    );
    expect(row("tvbus.enabled").querySelector("[data-applies]")).toHaveTextContent(
      "applies on restart",
    );
    expect(row("http.bind").querySelector("[data-applies]")).toHaveAttribute(
      "data-applies",
      "restart",
    );
    expect(screen.queryByTestId("applies-unknown")).toBeNull();
    expect(row("stream.prebuffer.max_bytes")).toHaveTextContent("128.0 MiB");
    expect(row("stream.prebuffer.max_bytes").querySelector("[data-source]")).toHaveTextContent(
      "Default",
    );
    expect(row("proxy.url")).toHaveTextContent("Set");
    expect(row("relay.tokens")).toHaveTextContent("Not set");
    expect(row("store.seed.ttl_secs").querySelector("[data-source]")).toHaveTextContent("From API");

    const nav = screen.getByRole("navigation", { name: "Settings groups" });
    expect(within(nav).getByRole("link", { name: /^All/ })).toHaveAttribute("aria-current", "page");
    expect(within(nav).getByRole("link", { name: /^Streams/ })).toHaveTextContent("25");
  });

  it("expands a row into its description, default, variable and layers", async () => {
    stubApi();
    renderApp("/settings?engine=home");
    const toggle = await screen.findByRole("button", { name: "stream.hls.window_segments" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const window = row("stream.hls.window_segments");
    expect(window).toHaveTextContent("Segments kept in the live playlist.");
    expect(window).toHaveTextContent("OUTPACE_HLS_WINDOW_SEGMENTS");
    expect(window).toHaveTextContent("Default8");
    const layers = within(window).getByRole("list", {
      name: "Layers of stream.hls.window_segments",
    });
    const items = within(layers).getAllByRole("listitem");
    expect(items.map((item) => item.firstChild?.textContent)).toEqual(["default", "file", "env"]);
    expect(items[1]).toHaveTextContent("(line 7)");
    expect(items[2]).toHaveAttribute("data-effective", "true");
    expect(items[2]).toHaveTextContent("in use");
  });

  it("lists layers only when more than one place sets the value", async () => {
    stubApi();
    renderApp("/settings?engine=home");
    fireEvent.click(await screen.findByRole("button", { name: "stream.prebuffer.max_bytes" }));
    expect(row("stream.prebuffer.max_bytes")).toHaveTextContent("Default128.0 MiB");
    expect(screen.queryByRole("list", { name: /^Layers of/ })).toBeNull();
  });

  it("spells out how a change applies and the planned class in the expanded row", async () => {
    stubApi();
    renderApp("/settings?engine=home");
    fireEvent.click(await screen.findByRole("button", { name: "store.seed.max_bytes" }));
    expect(row("store.seed.max_bytes")).toHaveTextContent("Appliesat the next engine start");
    expect(row("store.seed.max_bytes")).toHaveTextContent("Plannedlive");
    fireEvent.click(screen.getByRole("button", { name: "engine.max_sessions" }));
    expect(row("engine.max_sessions")).toHaveTextContent("Appliesnow, when Apply returns");
    expect(row("engine.max_sessions")).toHaveTextContent("Plannedlive, immediately");
    fireEvent.click(screen.getByRole("button", { name: "http.bind" }));
    expect(row("http.bind")).toHaveTextContent("Plannedreload (http unit)");
  });

  it("claims no current behaviour on engines that do not report applies", async () => {
    const body = mockProperties();
    for (const property of Object.values(body.properties)) {
      delete (property.meta as { applies?: string }).applies;
    }
    stubApi({
      engine: (method, url) =>
        method === "GET" && url.startsWith("/e/home/properties") ? Response.json(body) : undefined,
    });
    renderApp("/settings?engine=home");
    await screen.findByTestId("settings-group-stream");
    expect(screen.getByTestId("applies-unknown")).toHaveTextContent(
      "does not report which changes apply at once",
    );
    expect(document.querySelector("[data-applies]")).toBeNull();
    // No tag reads like the planned class as if it were what happens now.
    expect(row("store.seed.max_bytes")).not.toHaveTextContent(/live/i);
    fireEvent.click(screen.getByRole("button", { name: "store.seed.max_bytes" }));
    expect(row("store.seed.max_bytes")).toHaveTextContent(
      "Appliesnot reported by this engine version",
    );
    expect(row("store.seed.max_bytes")).toHaveTextContent("Plannedlive");
  });

  it("filters across groups by path, variable and description", async () => {
    stubApi();
    renderApp("/settings?engine=home");
    const filter = await screen.findByRole("searchbox", { name: "Filter settings" });
    fireEvent.change(filter, { target: { value: "OUTPACE_RTMP_BIND" } });
    expect(screen.getAllByRole("listitem").filter((item) => item.dataset.property)).toHaveLength(1);
    expect(row("broadcast.ingest.rtmp.bind")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Settings groups" });
    expect(within(nav).getByRole("link", { name: /^Broadcasting/ })).toHaveTextContent("1");
    expect(within(nav).getByRole("link", { name: /^Streams/ })).toHaveTextContent("0");

    fireEvent.change(filter, { target: { value: "nothing matches this" } });
    expect(screen.getByText("No setting matches the filter.")).toBeInTheDocument();

    fireEvent.change(filter, { target: { value: "" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Changed only" }));
    expect(row("stream.prebuffer.max_bytes")).toBeNull();
    expect(row("cast.enabled")).not.toBeNull();
  });

  it("shows one group from the URL and switches groups from the select", async () => {
    stubApi();
    const { router } = renderApp("/settings?engine=home&group=peer");
    await screen.findByTestId("settings-group-peer");
    expect(screen.queryByTestId("settings-group-stream")).toBeNull();
    const select = screen.getByRole("combobox", { name: "Group" });
    expect(select).toHaveValue("peer");
    fireEvent.change(select, { target: { value: "store" } });
    await screen.findByTestId("settings-group-store");
    expect(router.state.location.search).toEqual({ engine: "home", group: "store" });
  });

  it("falls back to the config summary on engines without properties", async () => {
    stubApi({
      engine: (_method, url) =>
        url.startsWith("/e/home/properties")
          ? new Response("Not Found", { status: 404 })
          : undefined,
    });
    renderApp("/settings?engine=home");
    await screen.findByText(/does not report runtime properties/);
    await screen.findByTestId("settings-group-listen");
    expect(row("listen.http")).toHaveTextContent("0.0.0.0:6878");
    expect(row("cache.seed_store_bytes")).toHaveTextContent("128.0 MiB");
    expect(row("cache.seed_store_bytes").querySelector("[data-source]")).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Changed only" })).toBeNull();
  });

  it("reports an unreachable engine", async () => {
    stubApi();
    renderApp("/settings?engine=office");
    expect(await screen.findByRole("alert")).toHaveTextContent("could not reach");
  });

  it("lists the dashboard's engines with their status", async () => {
    stubApi();
    renderApp("/settings?engine=home&group=dashboard");
    const section = await screen.findByTestId("settings-dashboard");
    await waitFor(() => expect(section.querySelectorAll("[data-engine]")).toHaveLength(3));
    const home = section.querySelector('[data-engine="home"]') as HTMLElement;
    expect(home).toHaveTextContent("Home server");
    expect(home).toHaveTextContent("v1.5.0");
    expect(home).toHaveTextContent("http://192.168.1.10:6878");
    expect(home).toHaveTextContent("selected");
    expect(section.querySelector('[data-engine="office"]')).toHaveTextContent("unreachable");
    expect(screen.queryByRole("searchbox", { name: "Filter settings" })).toBeNull();
  });
});
