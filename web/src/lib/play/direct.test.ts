import { afterEach, describe, expect, it, vi } from "vitest";

import type { StartOutcome } from "@/lib/play/api";
import {
  chooseManifestSource,
  clearProxyChoice,
  type DirectChecks,
  diagnoseDirectFailure,
  forceProxy,
  isMixedContent,
  isProxyForced,
  probeReachable,
  resetProxyChoices,
  type VideoEngine,
} from "@/lib/play/direct";

const SELECTOR = "cid:0123456789abcdef0123456789abcdef01234567";
const direct: VideoEngine = {
  id: "far",
  publicUrl: "https://engine.example.com/",
  directVideo: true,
};

function source(engine: VideoEngine, pageProtocol = "https:", force = false) {
  return chooseManifestSource({
    engine,
    network: "ace",
    selector: SELECTOR,
    pageProtocol,
    forceProxy: force,
  });
}

afterEach(() => {
  resetProxyChoices();
  vi.unstubAllGlobals();
});

describe("chooseManifestSource", () => {
  it("loads from the public URL when the engine has direct video", () => {
    expect(source(direct)).toEqual({
      kind: "direct",
      url: `https://engine.example.com/streams/ace/${SELECTOR}.m3u8`,
    });
    expect(source({ ...direct, publicUrl: "http://192.168.1.10:6878" }, "http:")).toEqual({
      kind: "direct",
      url: `http://192.168.1.10:6878/streams/ace/${SELECTOR}.m3u8`,
    });
  });

  it("uses the proxy without direct video or a public URL", () => {
    const proxied = { kind: "proxy", url: `/e/far/streams/ace/${SELECTOR}.m3u8`, skipped: null };
    expect(source({ ...direct, directVideo: false })).toEqual(proxied);
    expect(source({ ...direct, publicUrl: null })).toEqual(proxied);
  });

  it("falls back to the proxy for mixed content", () => {
    expect(source({ ...direct, publicUrl: "http://192.168.1.10:6878" }, "https:")).toMatchObject({
      kind: "proxy",
      url: `/e/far/streams/ace/${SELECTOR}.m3u8`,
      skipped: "mixed-content",
    });
  });

  it("honours the viewer's choice to play through the dashboard", () => {
    expect(source(direct, "https:", true)).toMatchObject({ kind: "proxy", skipped: "viewer" });
  });
});

describe("helpers", () => {
  it("detects mixed content", () => {
    expect(isMixedContent("https:", "http://x:6878/a")).toBe(true);
    expect(isMixedContent("https:", "https://x/a")).toBe(false);
    expect(isMixedContent("http:", "http://x/a")).toBe(false);
  });

  it("allows loopback over http, as browsers do", () => {
    expect(isMixedContent("https:", "http://localhost:6878/a")).toBe(false);
    expect(isMixedContent("https:", "http://127.0.0.1:6878/a")).toBe(false);
    expect(isMixedContent("https:", "http://127.10.20.30/a")).toBe(false);
    expect(isMixedContent("https:", "http://[::1]:6878/a")).toBe(false);
    expect(isMixedContent("https:", "http://localhost.example.com/a")).toBe(true);
    expect(isMixedContent("https:", "http://192.0.2.10:6878/a")).toBe(true);
  });

  it("remembers the proxy choice per engine for the session", () => {
    expect(isProxyForced("far")).toBe(false);
    forceProxy("far");
    expect(isProxyForced("far")).toBe(true);
    expect(isProxyForced("home")).toBe(false);
    expect(JSON.parse(sessionStorage.getItem("outpace-dash:proxy-video") ?? "[]")).toEqual(["far"]);
  });

  it("forgets the proxy choice for one engine", () => {
    forceProxy("far");
    forceProxy("home");
    clearProxyChoice("far");
    expect(isProxyForced("far")).toBe(false);
    expect(isProxyForced("home")).toBe(true);
    expect(JSON.parse(sessionStorage.getItem("outpace-dash:proxy-video") ?? "[]")).toEqual([
      "home",
    ]);
  });
});

const STARTED: StartOutcome = {
  kind: "started",
  pending: true,
  status: {
    phase: "resolving",
    error: null,
    reason: null,
    stalled: false,
    peers: null,
    title: null,
    normalization: null,
  },
};

function checks(overrides: Partial<DirectChecks> = {}): DirectChecks {
  return {
    start: async () => STARTED,
    managedHls: async () => false,
    probe: async () => true,
    ...overrides,
  };
}

describe("diagnoseDirectFailure", () => {
  it("blames the engine's origin list when the browser reaches it", async () => {
    expect(await diagnoseDirectFailure(checks())).toEqual({ kind: "blocked" });
  });

  it("reports an unreachable public URL", async () => {
    expect(await diagnoseDirectFailure(checks({ probe: async () => false }))).toEqual({
      kind: "unreachable",
    });
    const rejected = checks({ probe: () => Promise.reject(new Error("offline")) });
    expect(await diagnoseDirectFailure(rejected)).toEqual({ kind: "unreachable" });
  });

  it("shows the engine's error when the dashboard cannot start it either", async () => {
    const down = checks({
      start: async () => ({
        kind: "error",
        error: { status: 502, code: "engine_unreachable", message: "engine unreachable" },
      }),
    });
    expect(await diagnoseDirectFailure(down)).toEqual({
      kind: "error",
      status: 502,
      code: "engine_unreachable",
      message: "engine unreachable",
    });
  });

  it("blames an external origin the engine redirects to", async () => {
    const origin = checks({ start: async () => ({ kind: "origin_hls" }), probe: async () => true });
    expect(await diagnoseDirectFailure(origin)).toEqual({ kind: "origin" });
  });

  it("keeps blaming the engine when it relays the origin itself", async () => {
    const relayed = checks({
      start: async () => ({ kind: "origin_hls" }),
      managedHls: async () => true,
    });
    expect(await diagnoseDirectFailure(relayed)).toEqual({ kind: "blocked" });
  });
});

describe("probeReachable", () => {
  it("asks the engine's root without CORS", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await probeReachable("https://engine.example.com/")).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://engine.example.com/",
      expect.objectContaining({ mode: "no-cors" }),
    );
  });

  it("reports a failed request as unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    expect(await probeReachable("https://engine.example.com")).toBe(false);
  });

  it("gives up on a host that never answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new DOMException("aborted")));
          }),
      ),
    );
    expect(await probeReachable("https://engine.example.com", 10)).toBe(false);
  });
});
