import { afterEach, describe, expect, it } from "vitest";

import {
  chooseManifestSource,
  forceProxy,
  isDirectBlocked,
  isMixedContent,
  isProxyForced,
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

afterEach(() => resetProxyChoices());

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

  it("treats a missing status as blocked", () => {
    expect(isDirectBlocked(0)).toBe(true);
    expect(isDirectBlocked(null)).toBe(true);
    expect(isDirectBlocked(503)).toBe(false);
  });

  it("remembers the proxy choice per engine for the session", () => {
    expect(isProxyForced("far")).toBe(false);
    forceProxy("far");
    expect(isProxyForced("far")).toBe(true);
    expect(isProxyForced("home")).toBe(false);
    expect(JSON.parse(sessionStorage.getItem("outpace-dash:proxy-video") ?? "[]")).toEqual(["far"]);
  });
});
