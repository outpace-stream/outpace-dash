import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isProxyForced, resetProxyChoices } from "@/lib/play/direct";
import { BLOCKED_MANIFEST, FakeHls } from "@/test/fake-hls";
import { engine, renderPlayer, SELECTOR, stubMediaEnvironment } from "@/test/player";

vi.mock("hls.js", async () => ({ default: (await import("@/test/fake-hls")).FakeHls }));

const DIRECT = `https://engine.example.com/streams/ace/${SELECTOR}.m3u8`;
const PROXIED = `/e/far/streams/ace/${SELECTOR}.m3u8`;

/** Answers the proxy's start, engine summary and status routes, and the reachability probe. */
function routeFetch(
  routes: { start?: () => Response; engine?: () => Response; probe?: () => Promise<Response> } = {},
) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.mode === "no-cors") return routes.probe ? routes.probe() : new Response(null);
    if (init?.method === "POST") {
      return routes.start?.() ?? Response.json({ phase: "resolving" }, { status: 202 });
    }
    if (url.endsWith("/engine")) return routes.engine?.() ?? Response.json({ features: {} });
    return Response.json({ phase: "buffering" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function loaded(count = 1): Promise<FakeHls> {
  await waitFor(() => expect(FakeHls.instances.length).toBe(count));
  const instance = FakeHls.instances[count - 1];
  if (!instance) throw new Error("no hls.js instance");
  return instance;
}

beforeEach(() => {
  FakeHls.instances = [];
  resetProxyChoices();
  stubMediaEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Player direct video", () => {
  it("loads the manifest from the engine's public URL", async () => {
    renderPlayer(engine());
    const hls = await loaded();
    expect(hls.source).toBe(DIRECT);
    expect(screen.getByTestId("direct-video")).toBeInTheDocument();
    // A blocked direct request is retried once, not for a minute; 503 still waits.
    expect(hls.shouldRetryManifest(0, 0)).toBe(true);
    expect(hls.shouldRetryManifest(1, 0)).toBe(false);
    expect(hls.shouldRetryManifest(10, 503)).toBe(true);
  });

  it("loads through the proxy for engines without direct video", async () => {
    renderPlayer(engine({ directVideo: false }));
    const hls = await loaded();
    expect(hls.source).toBe(PROXIED);
    expect(screen.queryByTestId("direct-video")).toBeNull();
    expect(hls.shouldRetryManifest(5, 0)).toBe(true);
  });

  it("explains a CORS failure and falls back to the proxy for the session", async () => {
    const fetchMock = routeFetch();
    renderPlayer(engine());
    const hls = await loaded();
    hls.emit(FakeHls.Events.ERROR, BLOCKED_MANIFEST);

    const panel = await screen.findByTestId("direct-blocked");
    expect(panel).toHaveAttribute("data-cause", "blocked");
    expect(panel).toHaveTextContent("OUTPACE_MEDIA_CORS_ORIGINS");
    expect(panel).toHaveTextContent("OUTPACE_ALLOWED_HOSTS");
    // Reachability was checked through the dashboard and straight from the browser.
    expect(fetchMock).toHaveBeenCalledWith(
      `/e/far/streams/ace/${SELECTOR}`,
      expect.objectContaining({ method: "POST" }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      "https://engine.example.com/",
      expect.objectContaining({ mode: "no-cors" }),
    );
    expect(screen.getByLabelText("Dashboard origin")).toHaveValue(window.location.origin);
    expect(hls.destroyed).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Play through the dashboard instead/ }));
    const retry = await loaded(2);
    expect(retry.source).toBe(PROXIED);
    expect(screen.queryByTestId("direct-blocked")).toBeNull();
    expect(isProxyForced("far")).toBe(true);

    // The viewer can go back to direct video.
    fireEvent.click(await screen.findByRole("button", { name: /Try direct again/ }));
    expect((await loaded(3)).source).toBe(DIRECT);
    expect(isProxyForced("far")).toBe(false);
    expect(screen.queryByTestId("proxy-chosen")).toBeNull();
  });

  it("shows the engine's error when the dashboard cannot reach it either", async () => {
    routeFetch({
      start: () =>
        Response.json(
          { error: { code: "engine_unreachable", message: "The engine did not answer." } },
          { status: 502 },
        ),
    });
    renderPlayer(engine());
    (await loaded()).emit(FakeHls.Events.ERROR, BLOCKED_MANIFEST);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The engine did not answer.");
    expect(alert).toHaveTextContent("engine_unreachable");
    expect(alert).not.toHaveTextContent("OUTPACE_MEDIA_CORS_ORIGINS");
    expect(screen.queryByTestId("direct-blocked")).toBeNull();
  });

  it("says when this browser cannot reach the public URL", async () => {
    routeFetch({ probe: () => Promise.reject(new TypeError("Failed to fetch")) });
    renderPlayer(engine());
    (await loaded()).emit(FakeHls.Events.ERROR, BLOCKED_MANIFEST);
    const panel = await screen.findByTestId("direct-blocked");
    expect(panel).toHaveAttribute("data-cause", "unreachable");
    expect(panel).toHaveTextContent("this browser cannot reach https://engine.example.com");
    expect(panel).not.toHaveTextContent("OUTPACE_MEDIA_CORS_ORIGINS");
    fireEvent.click(screen.getByRole("button", { name: /Play through the dashboard instead/ }));
    expect((await loaded(2)).source).toBe(PROXIED);
  });

  it("blames an external HLS origin, not the engine's origin list", async () => {
    routeFetch({
      start: () =>
        Response.json(
          { error: { code: "origin_hls", message: "the source is an HLS origin" } },
          { status: 409 },
        ),
      engine: () => Response.json({ features: { managed_hls: false } }),
    });
    renderPlayer(engine());
    (await loaded()).emit(FakeHls.Events.ERROR, BLOCKED_MANIFEST);
    expect(await screen.findByText("External HLS source")).toBeInTheDocument();
    expect(screen.queryByTestId("direct-blocked")).toBeNull();
  });

  it("keeps retrying blocked loads after 503 warm-up retries", async () => {
    renderPlayer(engine());
    const hls = await loaded();
    for (let count = 0; count < 5; count++) expect(hls.shouldRetryManifest(count, 503)).toBe(true);
    expect(hls.shouldRetryManifest(5, 0)).toBe(true);
    expect(hls.shouldRetryManifest(6, 503)).toBe(true);
    expect(hls.shouldRetryManifest(7, 0)).toBe(false);
  });

  it("starts on the proxy once the viewer chose it this session", async () => {
    sessionStorage.setItem("outpace-dash:proxy-video", JSON.stringify(["far"]));
    renderPlayer(engine());
    expect((await loaded()).source).toBe(PROXIED);
    expect(screen.getByTestId("proxy-chosen")).toHaveTextContent("for this session");
  });

  it("does not treat an engine error status as a CORS failure", async () => {
    renderPlayer(engine());
    const hls = await loaded();
    hls.emit(FakeHls.Events.ERROR, {
      ...BLOCKED_MANIFEST,
      response: { code: 404, text: "Not Found" },
    });
    expect(await screen.findByRole("alert")).not.toHaveTextContent("OUTPACE_MEDIA_CORS_ORIGINS");
    expect(screen.queryByTestId("direct-blocked")).toBeNull();
  });
});

describe("Player direct video on native HLS", () => {
  beforeEach(() => {
    // Safari on an older iPhone: no MSE, native HLS.
    vi.stubGlobal("MediaSource", undefined);
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue("probably");
  });

  function video(): HTMLVideoElement {
    const element = screen.getByTestId("player").querySelector("video");
    if (!element) throw new Error("no video element");
    return element;
  }

  it("offers the proxy without blaming CORS", async () => {
    routeFetch();
    renderPlayer(engine());
    await waitFor(() => expect(video().getAttribute("src")).toBe(DIRECT));
    expect(video().hasAttribute("crossorigin")).toBe(false);
    fireEvent.error(video());

    const proxy = await screen.findByRole("button", {
      name: /Play through the dashboard instead/,
    });
    expect(screen.getByTestId("player")).toHaveTextContent(
      "The browser could not play the stream.",
    );
    expect(screen.getByTestId("player")).not.toHaveTextContent("CORS");
    expect(screen.getByTestId("player")).not.toHaveTextContent("OUTPACE_MEDIA_CORS_ORIGINS");
    expect(screen.queryByTestId("direct-blocked")).toBeNull();

    fireEvent.click(proxy);
    await waitFor(() => expect(video().getAttribute("src")).toBe(PROXIED));
    expect(FakeHls.instances).toHaveLength(0);
  });

  it("says when this browser cannot reach the public URL", async () => {
    routeFetch({ probe: () => Promise.reject(new TypeError("Load failed")) });
    renderPlayer(engine());
    await waitFor(() => expect(video().getAttribute("src")).toBe(DIRECT));
    fireEvent.error(video());
    const panel = await screen.findByTestId("direct-blocked");
    expect(panel).toHaveAttribute("data-cause", "unreachable");
  });
});
