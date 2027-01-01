import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockAnswer } from "@/mock/answer";
import { mockEngines } from "@/mock/engines";
import { mockGeoip } from "@/mock/geoip";
import { MOCK_RELAY_TOKEN } from "@/mock/ops";
import { renderApp } from "@/test/render";

type Call = { method: string; url: string };

/** Engine routes a test answers itself before the shared mocks, keyed by `METHOD url`. */
let overrides: Map<string, Response>;
/** The dashboard's `/api/engines` body. */
let enginesBody: unknown;
/** Optional override for `GET /api/geoip`. */
let geoip: ((url: string) => Response) | undefined;

/** Routes `fetch` through the same mock responses the dev server uses. */
function stubOpsApi() {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    calls.push({ method, url });
    if (url.startsWith("/healthz")) return Response.json({ status: "ok", version: "0.1.0" });
    if (url.startsWith("/api/engines")) return Response.json(enginesBody);
    if (url.startsWith("/api/geoip")) {
      return geoip?.(url) ?? Response.json(mockGeoip(url));
    }
    const override = overrides.get(`${method} ${url}`);
    if (override) return override.clone();
    const reply = mockAnswer(method, url);
    if (!reply) return new Response("not found", { status: 404 });
    if (reply.body === undefined) return new Response(null, { status: reply.status });
    const text = typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
    return new Response(text, {
      status: reply.status,
      headers: { "Content-Type": reply.contentType ?? "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { calls, fetchMock };
}

let calls: Call[];
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  localStorage.clear();
  overrides = new Map();
  enginesBody = mockEngines;
  geoip = undefined;
  ({ calls, fetchMock } = stubOpsApi());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Support sources", () => {
  it("focuses the confirm step, returns focus on Cancel and announces a timeout", async () => {
    renderApp("/support?engine=home");
    const item = (await screen.findByText("relay1")).closest("li") as HTMLElement;
    fireEvent.click(within(item).getByRole("button", { name: "Stop" }));
    expect(within(item).getByRole("button", { name: "Stop relay1" })).toHaveFocus();
    fireEvent.click(within(item).getByRole("button", { name: "Cancel" }));
    expect(within(item).getByRole("button", { name: "Stop" })).toHaveFocus();

    vi.useFakeTimers();
    try {
      fireEvent.click(within(item).getByRole("button", { name: "Stop" }));
      expect(within(item).getByRole("button", { name: "Stop relay1" })).toHaveFocus();
      act(() => vi.advanceTimersByTime(5000));
      expect(within(item).getByRole("button", { name: "Stop" })).toHaveFocus();
      expect(within(item).getByText(/Stop relay1 cancelled/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists sources and stops one after confirmation", async () => {
    renderApp("/support?engine=home");
    const row = await screen.findByText("relay1");
    const item = row.closest("li") as HTMLElement;
    expect(within(item).getByText("running")).toBeInTheDocument();

    fireEvent.click(within(item).getByRole("button", { name: "Stop" }));
    expect(calls.some((call) => call.method === "POST")).toBe(false);
    fireEvent.click(within(item).getByRole("button", { name: "Stop relay1" }));
    await waitFor(() =>
      expect(calls).toContainEqual({ method: "POST", url: "/e/home/support/relay1/stop" }),
    );
    await waitFor(() => expect(within(item).getByText("stopped")).toBeInTheDocument());

    fireEvent.click(within(item).getByRole("button", { name: /Start/ }));
    await waitFor(() =>
      expect(calls).toContainEqual({ method: "POST", url: "/e/home/support/relay1/start" }),
    );
  });

  it("shows only the selected engine, defaulting to the first reachable one", async () => {
    renderApp("/support");
    await screen.findByText("relay2");
    expect(screen.queryByText(/No support sources are declared/)).toBeNull();
  });

  it("explains an unreachable engine", async () => {
    renderApp("/support?engine=office");
    await screen.findByText(/could not reach this engine/);
  });
});

describe("Origin HLS", () => {
  it("shows relay status and stops a viewer by pasted stop URL", async () => {
    renderApp("/engine?engine=home");
    await screen.findByText("Active relay viewers");
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: `/origin-hls/${MOCK_RELAY_TOKEN}` } });
    fireEvent.click(screen.getByRole("button", { name: "Stop viewer" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm stop" }));
    await screen.findByText("Relay viewer stopped.");
    expect(calls).toContainEqual({
      method: "DELETE",
      url: `/e/home/origin-hls/${MOCK_RELAY_TOKEN}`,
    });
  });

  it("reports an unknown token", async () => {
    renderApp("/engine?engine=home");
    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "expired-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Stop viewer" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm stop" }));
    await screen.findByText(/unknown, expired or already stopped/);
  });

  it("shows a proxy 404 as a failure, not a missing viewer", async () => {
    overrides.set(
      "DELETE /e/home/origin-hls/some-token",
      Response.json(
        { error: { code: "unknown_engine", message: "unknown engine" } },
        { status: 404 },
      ),
    );
    renderApp("/engine?engine=home");
    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "some-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Stop viewer" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm stop" }));
    await screen.findByText(/not in the dashboard's config file/);
    expect(screen.queryByText(/unknown, expired or already stopped/)).not.toBeInTheDocument();
  });

  it("focuses the confirm step and returns focus on Cancel", async () => {
    renderApp("/engine?engine=home");
    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "some-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Stop viewer" }));
    expect(screen.getByRole("button", { name: "Confirm stop" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Stop viewer" })).toHaveFocus();
  });

  it("is left out while the relay is off, and when an older engine does not report it", async () => {
    renderApp("/engine?engine=nas");
    await screen.findByTestId("engine-features");
    await waitFor(() =>
      expect(calls).toContainEqual({ method: "GET", url: "/e/nas/origin-hls/status" }),
    );
    expect(screen.queryByText("Origin HLS relay")).toBeNull();
  });

  it("is not asked about when the engine reports the feature off", async () => {
    const summary = structuredClone(mockAnswer("GET", "/e/home/engine")?.body) as {
      features: Record<string, unknown>;
    };
    summary.features.managed_hls = false;
    overrides.set("GET /e/home/engine", Response.json(summary));
    renderApp("/engine?engine=home");
    await screen.findByTestId("engine-features");
    expect(screen.queryByText("Origin HLS relay")).toBeNull();
    expect(calls.some((call) => call.url.includes("/origin-hls/"))).toBe(false);
  });

  it("no longer has a page of its own", async () => {
    renderApp("/origin-hls?engine=home");
    await screen.findByRole("navigation", { name: "Sections" });
    expect(screen.queryByText("Origin HLS relay")).toBeNull();
  });
});

describe("Engine network and peers", () => {
  it("shows an indefinite lease and unknown reachability", async () => {
    const summary = structuredClone(mockAnswer("GET", "/e/home/engine")?.body) as {
      network: { inbound: Record<string, unknown>; port_mapping: Record<string, unknown> };
    };
    summary.network.port_mapping.lease_seconds = 0;
    summary.network.inbound.reachable = null;
    overrides.set("GET /e/home/engine", Response.json(summary));
    renderApp("/engine?engine=home");
    const mapping = await screen.findByTestId("port-mapping-section");
    expect(await within(mapping).findByText("indefinite")).toBeInTheDocument();
    const inbound = screen.getByTestId("inbound-section");
    expect(within(inbound).getByText("unknown")).toBeInTheDocument();
    expect(within(inbound).queryByText("not yet reached")).not.toBeInTheDocument();
  });

  it("shows port mapping, DHT and listen addresses", async () => {
    renderApp("/engine?engine=home");
    const mapping = await screen.findByTestId("port-mapping-section");
    await within(mapping).findByText("mapped");
    expect(within(mapping).getByText("203.0.113.7:8621")).toBeInTheDocument();
    expect(within(mapping).getByText("10 min ago")).toBeInTheDocument();
    const dht = screen.getByTestId("dht-section");
    expect(within(dht).getByText("bootstrap ok")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy peer address" })).toBeInTheDocument();
  });

  it("flags the observed public IP by country, with the DB-IP credit", async () => {
    renderApp("/engine?engine=home");
    const inbound = await screen.findByTestId("inbound-section");
    expect(await within(inbound).findByRole("img", { name: "Germany" })).toHaveAttribute(
      "data-country",
      "DE",
    );
    expect(within(inbound).getByText("203.0.113.24")).toBeInTheDocument();
    expect(within(inbound).getByRole("link", { name: "IP Geolocation by DB-IP" })).toHaveAttribute(
      "href",
      "https://db-ip.com",
    );
    const lookups = () =>
      fetchMock.mock.calls.filter(([input]) => String(input).startsWith("/api/geoip"));
    await waitFor(() => expect(lookups()).toHaveLength(1));
    expect(decodeURIComponent(String(lookups()[0]?.[0]))).toBe("/api/geoip?ip=203.0.113.24");
  });

  it("shows no observed-IP flag or credit without a country database", async () => {
    geoip = () => Response.json({ error: "geoip_unavailable" }, { status: 503 });
    renderApp("/engine?engine=home");
    const inbound = await screen.findByTestId("inbound-section");
    await within(inbound).findByText("203.0.113.24");
    expect(within(inbound).queryByRole("img", { name: "Germany" })).toBeNull();
    expect(within(inbound).queryByRole("link", { name: "IP Geolocation by DB-IP" })).toBeNull();
  });

  it("degrades on an engine without network status", async () => {
    renderApp("/engine?engine=nas");
    const policy = await screen.findByTestId("policy-section");
    await within(policy).findByText("Allowlisted peers");
    expect(within(policy).getAllByText("private").length).toBeGreaterThan(0);
    const dht = await screen.findByTestId("dht-section");
    expect(within(dht).getByText(/Not reported by this engine version/)).toBeInTheDocument();
  });
});

describe("Engine", () => {
  it("shows version, sessions and features, and leaves configuration to Settings", async () => {
    renderApp("/engine?engine=home");
    await screen.findAllByText("1.5.0");
    expect(screen.getByText("of 8")).toBeInTheDocument();
    await screen.findByText("healthy");
    const features = screen.getByTestId("engine-features");
    expect(within(features).getByText("support sources")).toBeInTheDocument();
    expect(features.querySelector('[data-feature="timeshift"]')).toHaveAttribute(
      "data-on",
      "false",
    );
    expect(screen.queryByText("Configuration (read-only)")).toBeNull();
    expect(
      within(screen.getByRole("main")).getByRole("link", { name: "Settings" }),
    ).toHaveAttribute("href", expect.stringMatching(/^\/settings/));
  });

  it("hints when direct video is configured but the engine allows no origin", async () => {
    enginesBody = withDirectVideo();
    renderApp("/engine?engine=home");
    const section = await screen.findByTestId("engine-direct-video");
    expect(within(section).getByText("not set on the engine")).toBeInTheDocument();
    expect(section).toHaveTextContent(`OUTPACE_MEDIA_CORS_ORIGINS=${window.location.origin}`);
  });

  it("confirms direct video when the engine allows origins", async () => {
    enginesBody = withDirectVideo();
    const summary = mockAnswer("GET", "/e/home/engine")?.body as {
      config: { http: Record<string, unknown> };
    };
    summary.config.http.media_cors_origin_count = 1;
    overrides.set("GET /e/home/engine", Response.json(summary));
    renderApp("/engine?engine=home");
    const section = await screen.findByTestId("engine-direct-video");
    expect(within(section).getByText("engine allows 1 origin")).toBeInTheDocument();
  });

  it("hints on an older engine that does not report media CORS", async () => {
    enginesBody = withDirectVideo();
    overrides.set("GET /e/home/engine", new Response("Not Found", { status: 404 }));
    renderApp("/engine?engine=home");
    const section = await screen.findByTestId("engine-direct-video");
    expect(section).toHaveTextContent(/does not report media CORS/);
  });

  it("shows no direct video section for engines without it", async () => {
    renderApp("/engine?engine=home");
    await screen.findByTestId("engine-features");
    expect(screen.queryByTestId("engine-direct-video")).toBeNull();
  });

  it("falls back to the dashboard's version for older engines", async () => {
    overrides.set("GET /e/nas/engine", new Response("Not Found", { status: 404 }));
    renderApp("/engine?engine=nas");
    await screen.findByText(/does not report a summary/);
    expect(screen.getByText("1.4.2")).toBeInTheDocument();
  });
});

/** The mock engine list with direct video on for `home`. */
function withDirectVideo() {
  return {
    ...mockEngines,
    engines: mockEngines.engines.map((engine) =>
      engine.id === "home" ? { ...engine, direct_video: true } : engine,
    ),
  };
}
