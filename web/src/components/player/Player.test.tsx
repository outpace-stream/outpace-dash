import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isProxyForced, resetProxyChoices } from "@/lib/play/direct";
import { BLOCKED_MANIFEST, FakeHls } from "@/test/fake-hls";
import { engine, renderPlayer, SELECTOR, stubMediaEnvironment } from "@/test/player";

vi.mock("hls.js", async () => ({ default: (await import("@/test/fake-hls")).FakeHls }));

const DIRECT = `https://engine.example.com/streams/ace/${SELECTOR}.m3u8`;
const PROXIED = `/e/far/streams/ace/${SELECTOR}.m3u8`;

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
    renderPlayer(engine());
    const hls = await loaded();
    hls.emit(FakeHls.Events.ERROR, BLOCKED_MANIFEST);

    const panel = await screen.findByTestId("direct-blocked");
    expect(panel).toHaveTextContent("OUTPACE_MEDIA_CORS_ORIGINS");
    expect(screen.getByLabelText("Dashboard origin")).toHaveValue(window.location.origin);
    expect(hls.destroyed).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Play through the dashboard instead/ }));
    const retry = await loaded(2);
    expect(retry.source).toBe(PROXIED);
    expect(screen.queryByTestId("direct-blocked")).toBeNull();
    expect(isProxyForced("far")).toBe(true);
  });

  it("starts on the proxy once the viewer chose it this session", async () => {
    sessionStorage.setItem("outpace-dash:proxy-video", JSON.stringify(["far"]));
    renderPlayer(engine());
    expect((await loaded()).source).toBe(PROXIED);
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
