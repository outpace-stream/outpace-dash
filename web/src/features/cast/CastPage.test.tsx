import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetMockCasts } from "@/mock/cast";
import { renderApp, stubApi } from "@/test/render";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";

const TVBUS = "12R813tVL89596Gs7ZZzu69PJGfA1ayFy9S9nbRBXKtr5iJpZGo";

type Call = { method: string; url: string; body?: string };

function stubCast(engine?: (method: string, url: string) => Response | undefined) {
  const calls: Call[] = [];
  stubApi({
    engine: (method, url, body) => {
      calls.push({ method, url, body });
      return engine?.(method, url);
    },
  });
  return calls;
}

const target = (id: string) => document.querySelector(`[data-cast-target="${id}"]`) as HTMLElement;

describe("Cast devices", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetMockCasts();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("lists renderers with their status", async () => {
    stubCast();
    renderApp("/cast?engine=home");
    const list = await screen.findByRole("list", { name: "Renderers" });
    expect(within(list).getByText("Living room TV")).toBeInTheDocument();
    const tv = target("a1b2c3d4e5f60718");
    expect(within(tv).getByText("Example Displays Panel 55 · 192.0.2.21")).toBeInTheDocument();
    expect(await within(tv).findByText("playing")).toBeInTheDocument();
    expect(within(tv).getByText(`ace/${ID}`)).toBeInTheDocument();
    const speaker = target("0f1e2d3c4b5a6978");
    expect(await within(speaker).findByText("Not casting from this engine.")).toBeInTheDocument();
    expect(within(speaker).getByRole("button", { name: "Stop" })).toBeDisabled();
  });

  it("stops a cast only after confirmation", async () => {
    const calls = stubCast();
    renderApp("/cast?engine=home");
    await screen.findByRole("list", { name: "Renderers" });
    const tv = target("a1b2c3d4e5f60718");
    await within(tv).findByText("playing");
    fireEvent.click(within(tv).getByRole("button", { name: "Stop" }));
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.click(
      within(tv).getByRole("button", { name: "Stop whatever Living room TV is playing" }),
    );
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "POST",
        url: "/e/home/cast/targets/a1b2c3d4e5f60718/stop",
        body: undefined,
      }),
    );
    expect(await within(tv).findByText("stopped")).toBeInTheDocument();
  });

  it("offers Stop when the status cannot be read", async () => {
    const calls = stubCast((_method, url) =>
      url.endsWith("/0f1e2d3c4b5a6978/status")
        ? Response.json({ error: "renderer_unreachable", message: "timed out" }, { status: 502 })
        : undefined,
    );
    renderApp("/cast?engine=home");
    await screen.findByRole("list", { name: "Renderers" });
    const speaker = target("0f1e2d3c4b5a6978");
    expect(await within(speaker).findByText(/The renderer did not answer/)).toBeInTheDocument();
    fireEvent.click(within(speaker).getByRole("button", { name: "Stop" }));
    fireEvent.click(
      within(speaker).getByRole("button", { name: "Stop whatever Kitchen speaker is playing" }),
    );
    await waitFor(() =>
      expect(calls.map((call) => `${call.method} ${call.url}`)).toContain(
        "POST /e/home/cast/targets/0f1e2d3c4b5a6978/stop",
      ),
    );
  });

  it("cancels an armed stop after a timeout", async () => {
    stubCast();
    renderApp("/cast?engine=home");
    await screen.findByRole("list", { name: "Renderers" });
    const tv = target("a1b2c3d4e5f60718");
    await within(tv).findByText("playing");
    vi.useFakeTimers();
    fireEvent.click(within(tv).getByRole("button", { name: "Stop" }));
    act(() => vi.advanceTimersByTime(5000));
    expect(within(tv).getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(within(tv).getByText(/cancelled: not confirmed in time/)).toBeInTheDocument();
  });

  it("casts a pasted id with only the network and id in the body", async () => {
    const calls = stubCast();
    renderApp("/cast?engine=home");
    const form = await screen.findByRole("form", { name: "Cast a stream" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Stream" }), {
      target: { value: "0123456789ABCDEF0123456789abcdef01234567" },
    });
    fireEvent.change(within(form).getByRole("combobox", { name: "Renderer" }), {
      target: { value: "9a8b7c6d5e4f3021" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Cast" }));
    expect(await within(form).findByRole("status")).toHaveTextContent(`Casting ace/${ID} to`);
    expect(calls).toContainEqual({
      method: "POST",
      url: "/e/home/cast/targets/9a8b7c6d5e4f3021/play",
      body: JSON.stringify({ network: "ace", id: ID }),
    });
  });

  it("hands the renderer the address the viewer picked", async () => {
    const calls = stubCast();
    renderApp("/cast?engine=home");
    const form = await screen.findByRole("form", { name: "Cast a stream" });
    const address = await within(form).findByRole("combobox", { name: "Address for the TV" });
    expect(address).toHaveValue("");
    // Useless to a TV: the engine's own loopback and its public IP.
    expect(within(address).queryByRole("option", { name: /Localhost|Public IP/ })).toBeNull();
    fireEvent.change(address, { target: { value: "http://192.168.100.10:6878" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Stream" }), {
      target: { value: ID },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Cast" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "POST",
        url: "/e/home/cast/targets/a1b2c3d4e5f60718/play",
        body: JSON.stringify({ network: "ace", id: ID, base_url: "http://192.168.100.10:6878" }),
      }),
    );
  });

  it("casts a bare id as an infohash when asked", async () => {
    const calls = stubCast();
    renderApp("/cast?engine=home");
    const form = await screen.findByRole("form", { name: "Cast a stream" });
    expect(within(form).queryByRole("checkbox")).toBeNull();
    fireEvent.change(within(form).getByRole("textbox", { name: "Stream" }), {
      target: { value: ID.slice(4) },
    });
    fireEvent.click(within(form).getByRole("checkbox", { name: /Treat as an infohash/ }));
    fireEvent.click(within(form).getByRole("button", { name: "Cast" }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: "POST",
        url: "/e/home/cast/targets/a1b2c3d4e5f60718/play",
        body: JSON.stringify({ network: "ace", id: `ih:${ID.slice(4)}` }),
      }),
    );
  });

  it("casts a tvbus:// link on its own network, id case kept", async () => {
    const calls = stubCast();
    renderApp("/cast?engine=home");
    const form = await screen.findByRole("form", { name: "Cast a stream" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Stream" }), {
      target: { value: `TVBus://${TVBUS}` },
    });
    expect(within(form).queryByRole("checkbox")).toBeNull();
    expect(within(form).getByText("TVBus channel (experimental)")).toBeInTheDocument();
    fireEvent.click(within(form).getByRole("button", { name: "Cast" }));
    expect(await within(form).findByRole("status")).toHaveTextContent(`Casting tvbus/${TVBUS} to`);
    expect(calls).toContainEqual({
      method: "POST",
      url: "/e/home/cast/targets/a1b2c3d4e5f60718/play",
      body: JSON.stringify({ network: "tvbus", id: TVBUS }),
    });
  });

  it("explains TVBus off instead of casting", async () => {
    const calls = stubCast((_method, url) =>
      url === "/e/home/networks" ? Response.json({ networks: ["ace"] }) : undefined,
    );
    renderApp("/cast?engine=home");
    const form = await screen.findByRole("form", { name: "Cast a stream" });
    const input = within(form).getByRole("textbox", { name: "Stream" });
    fireEvent.change(input, { target: { value: `tvbus://${TVBUS}` } });
    expect(await within(form).findByTestId("tvbus-off")).toHaveTextContent(
      "TVBus is off on Home server",
    );
    expect(within(form).getByRole("button", { name: "Cast" })).toBeDisabled();
    fireEvent.submit(form);
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    // An Ace id is unaffected.
    fireEvent.change(input, { target: { value: ID } });
    expect(within(form).queryByTestId("tvbus-off")).toBeNull();
    expect(within(form).getByRole("button", { name: "Cast" })).toBeEnabled();
  });

  it("rejects input that is not a stream id", async () => {
    stubCast();
    renderApp("/cast?engine=home");
    const form = await screen.findByRole("form", { name: "Cast a stream" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Stream" }), {
      target: { value: "not an id" },
    });
    expect(within(form).getByRole("button", { name: "Cast" })).toBeDisabled();
    expect(within(form).getByText(/without spaces/)).toBeInTheDocument();
  });

  it("refreshes discovery on demand", async () => {
    const calls = stubCast();
    renderApp("/cast?engine=home");
    await screen.findByRole("list", { name: "Renderers" });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() =>
      expect(calls.map((call) => call.url)).toContain("/e/home/cast/targets?refresh=1"),
    );
  });

  it("shows the off notice and never asks an engine with casting off", async () => {
    const calls = stubCast();
    renderApp("/cast?engine=nas");
    expect(await screen.findByTestId("cast-off")).toHaveTextContent("OUTPACE_ENABLE_CAST=1");
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    expect(calls.some((call) => call.url.includes("/cast/"))).toBe(false);
  });

  it("degrades on an older engine without a summary or cast routes", async () => {
    stubCast((_method, url) =>
      url === "/e/home/engine" || url.startsWith("/e/home/cast/")
        ? new Response(null, { status: 404 })
        : undefined,
    );
    renderApp("/cast?engine=home");
    expect(await screen.findByTestId("cast-off")).toHaveTextContent("predates");
  });

  it("shows only the selected engine", async () => {
    stubCast();
    renderApp("/cast");
    // With nothing selected, the first reachable engine (Home server) is shown.
    const list = await screen.findByRole("list", { name: "Renderers" });
    expect(within(list).getByText("Living room TV")).toBeInTheDocument();
    expect(screen.queryByTestId("cast-off")).toBeNull();
  });

  it("shows an unreachable engine's error", async () => {
    stubCast();
    renderApp("/cast?engine=office");
    expect(await screen.findByRole("alert")).toHaveTextContent("could not reach");
  });

  it("explains a loopback bind when a cast fails", async () => {
    stubCast((method, url) =>
      method === "POST" && url.endsWith("/play")
        ? Response.json(
            { error: "loopback_bind", message: "OUTPACE_BIND is loopback" },
            { status: 409 },
          )
        : undefined,
    );
    renderApp("/cast?engine=home");
    const form = await screen.findByRole("form", { name: "Cast a stream" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Stream" }), {
      target: { value: ID },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Cast" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "loopback address (OUTPACE_BIND)",
    );
  });
});
