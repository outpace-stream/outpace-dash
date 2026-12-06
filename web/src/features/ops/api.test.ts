import { describe, expect, it } from "vitest";

import { MOCK_RELAY_TOKEN, opsMockResponse } from "@/mock/ops";

import {
  classifyError,
  ERROR_POLL_MS,
  featureState,
  POLL_MS,
  parseEngineSummary,
  parseNetworkPolicy,
  parseNetworks,
  parseOriginHlsStatus,
  parseOriginToken,
  parseSupport,
  pollInterval,
  supportCanStart,
  supportCommandPath,
} from "./api";

const NOW = 1_764_900_000;

function mockBody(engineId: string, route: string): unknown {
  return opsMockResponse("GET", engineId, route, NOW)?.body;
}

describe("classifyError", () => {
  it("treats a plain 404 as a route this engine version lacks", () => {
    const error = classifyError(404, "Not Found");
    expect(error.kind).toBe("unsupported");
  });

  it("keeps proxy refusals with an envelope as failures", () => {
    const error = classifyError(404, { error: { code: "route_not_proxied", message: "x" } });
    expect(error.kind).toBe("failed");
    expect(error.code).toBe("route_not_proxied");
    expect(error.message).toMatch(/does not proxy/);
  });

  it("maps proxy gateway errors to unreachable", () => {
    expect(classifyError(502, { error: { code: "engine_unreachable" } }).kind).toBe("unreachable");
    expect(classifyError(504, { error: { code: "engine_timeout" } }).kind).toBe("unreachable");
    expect(classifyError(502, "Bad Gateway").kind).toBe("unreachable");
    expect(classifyError(502, { error: { code: "external_redirect" } }).kind).toBe("failed");
  });

  it("explains cross-origin refusals", () => {
    const error = classifyError(403, { error: { code: "cross_origin" } });
    expect(error.kind).toBe("failed");
    expect(error.message).toMatch(/cross-origin/);
  });
});

describe("pollInterval", () => {
  it("backs off after an error", () => {
    expect(pollInterval({ state: { status: "success" } } as never)).toBe(POLL_MS);
    expect(pollInterval({ state: { status: "error" } } as never)).toBe(ERROR_POLL_MS);
  });
});

describe("parseSupport", () => {
  it("maps engine fields and drops malformed entries", () => {
    const sources = parseSupport([
      {
        name: "relay1",
        epoch: 2,
        state: "running",
        reason: null,
        attempts: 1,
        downloaded: 1024,
        retry_ms: 0,
        transition_pending: true,
      },
      { name: "odd", state: "paused" },
      { state: "running" },
      "junk",
    ]);
    expect(sources).toHaveLength(2);
    expect(sources[0]).toMatchObject({
      name: "relay1",
      state: "running",
      downloaded: 1024,
      retryMs: 0,
      transitionPending: true,
    });
    expect(sources[1]?.state).toBe("unknown");
  });

  it("rejects a non-array body", () => {
    expect(() => parseSupport({})).toThrow(/support/);
  });

  it("parses the mock list", () => {
    expect(parseSupport(mockBody("home", "/support")).map((item) => item.state)).toContain(
      "retrying",
    );
  });

  it("chooses start or stop and encodes names", () => {
    expect(supportCanStart("stopped")).toBe(true);
    expect(supportCanStart("error")).toBe(true);
    expect(supportCanStart("retrying")).toBe(false);
    expect(supportCommandPath("relay 1", "stop")).toBe("/support/relay%201/stop");
  });
});

describe("parseOriginHlsStatus and parseOriginToken", () => {
  it("parses relay status", () => {
    expect(parseOriginHlsStatus({ enabled: true, active_sessions: 2 })).toEqual({
      enabled: true,
      activeSessions: 2,
    });
    expect(parseOriginHlsStatus({})).toEqual({ enabled: false, activeSessions: null });
  });

  it("extracts tokens from tokens, stop URLs and playlist URLs", () => {
    expect(parseOriginToken(` ${MOCK_RELAY_TOKEN} `)).toBe(MOCK_RELAY_TOKEN);
    expect(parseOriginToken("/origin-hls/abc_DEF-1")).toBe("abc_DEF-1");
    expect(parseOriginToken("http://192.0.2.10:6878/origin-hls/tok123/0.m3u8")).toBe("tok123");
    expect(parseOriginToken("/origin-hls/status")).toBeNull();
    expect(parseOriginToken("status")).toBeNull();
    expect(parseOriginToken(" status ")).toBeNull();
    expect(parseOriginToken("/streams/ace/x")).toBeNull();
    expect(parseOriginToken("")).toBeNull();
  });
});

describe("parseNetworkPolicy and parseNetworks", () => {
  it("parses public and private policies", () => {
    const home = parseNetworkPolicy(mockBody("home", "/network-policy"));
    expect(home).toMatchObject({ mode: "public", allowedPeerCount: null });
    expect(home.proxy).toMatchObject({ mode: "fallback", path: "direct", dht: true });
    const nas = parseNetworkPolicy(mockBody("nas", "/network-policy"));
    expect(nas).toMatchObject({ mode: "private", allowedPeerCount: 3 });
  });

  it("tolerates engines without a proxy object", () => {
    expect(parseNetworkPolicy({ mode: "public", allowed_peer_count: null }).proxy).toBeNull();
  });

  it("parses networks", () => {
    expect(parseNetworks({ networks: ["ace", 3] })).toEqual(["ace"]);
    expect(() => parseNetworks([])).toThrow();
  });
});

describe("parseEngineSummary", () => {
  it("maps the full summary", () => {
    const summary = parseEngineSummary(mockBody("home", "/engine"));
    expect(summary.version).toBe("1.5.0");
    expect(summary.sessions).toEqual({
      activeSessions: 2,
      viewers: 3,
      occupiedSessions: 3,
      maxSessions: 8,
    });
    expect(summary.features?.support_sources).toBe(true);
    expect(summary.features?.["audio_normalization.hls"]).toBe(false);
    expect(summary.listen?.peer).toBe("[::]:8621");
    expect(summary.listen?.resolver_relay).toBeNull();
    const peers = summary.config.find((group) => group.section === "peers");
    expect(peers?.entries).toContainEqual(["max_inbound_peers", 64]);
    const general = summary.config.find((group) => group.section === "general");
    expect(general?.entries).toContainEqual(["acestream_identity", false]);
    expect(summary.network?.portMapping).toMatchObject({
      state: "mapped",
      externalPort: 8621,
      lastRefreshUnix: NOW - 600,
      lastError: "natpmp",
    });
    expect(summary.network?.dht).toMatchObject({ bootstrap: "ok", lastResponseUnix: NOW - 12 });
    expect(summary.network?.inbound?.crossCheck).toBe("match");
  });

  it("degrades when parts are missing", () => {
    const summary = parseEngineSummary({ version: "1.5.2", features: { cast: true } });
    expect(summary.network).toBeNull();
    expect(summary.listen).toBeNull();
    expect(summary.sessions).toBeNull();
    expect(summary.config).toEqual([]);
    expect(featureState(summary, "cast")).toBe(true);
    expect(featureState(summary, "managed_hls")).toBeNull();
    expect(featureState(null, "cast")).toBeNull();
  });

  it("maps disabled network parts", () => {
    const summary = parseEngineSummary({
      network: {
        mode: "private",
        inbound: { enabled: false },
        port_mapping: { enabled: false, state: "disabled" },
        dht: { enabled: false, disabled_reason: "private" },
      },
    });
    expect(summary.network?.inbound?.enabled).toBe(false);
    expect(summary.network?.portMapping?.state).toBe("disabled");
    expect(summary.network?.dht?.disabledReason).toBe("private");
  });
});
