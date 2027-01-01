/**
 * Synthetic engine responses for the Support sources, Origin HLS, Network and Engine pages,
 * served under `/e/{engine}/…` by the mock plugin (`OUTPACE_DASH_MOCK=1`). Never bundled.
 *
 * - `home` (and any other id): a current engine with every operations feature on,
 *   TVBus included.
 * - `nas`: an engine without TVBus, whose `GET /engine` summary (from the stream and broadcast mocks) carries
 *   no network status, in private peer mode, relay off.
 * - `office` and `2`: unreachable, as the dashboard proxy reports it.
 *
 * `home` also answers `GET /properties` (from `properties.ts`); `nas` predates it (404).
 *
 * Names and addresses are synthetic (TEST-NET and documentation ranges); no content ids.
 */
import { mockProperties } from "./properties.ts";

export interface MockResponse {
  status: number;
  body?: unknown;
  /** Defaults to JSON when a body is present. */
  contentType?: string;
  headers?: Record<string, string>;
}

/** The token the mock relay accepts on `DELETE /origin-hls/{token}`. */
export const MOCK_RELAY_TOKEN = "mock-relay-token-1";

/** Support source states for the `home` engine; start and stop change them. */
const supportState = new Map<string, string>([
  ["relay1", "running"],
  ["relay2", "retrying"],
  ["standby", "stopped"],
  ["relay-with-a-deliberately-long-declaration-name-for-layout-check", "error"],
]);

function supportList() {
  return [...supportState].map(([name, state], index) => ({
    name,
    epoch: 3 + index,
    state,
    reason:
      state === "retrying" ? "discovery_failed" : state === "error" ? "protected_content" : null,
    attempts: state === "running" ? 1 : state === "retrying" ? 4 : state === "error" ? 1 : 0,
    downloaded: state === "running" ? 734_003_200 + index : 0,
    retry_ms: state === "retrying" ? 8_000 : 0,
    transition_pending: false,
  }));
}

function engineSummary(now: number) {
  return {
    version: "1.5.0",
    build: {
      os: "linux",
      arch: "x86_64",
      debug: false,
      srt_support: true,
      allocator: "jemalloc",
    },
    uptime_seconds: 3 * 86_400 + 4 * 3_600 + 17 * 60,
    memory: {
      allocator: "jemalloc",
      allocated: 41_943_040,
      active: 50_331_648,
      resident: 67_108_864,
      retained: 16_777_216,
      mapped: 83_886_080,
    },
    networks: ["ace", "tvbus"],
    sessions: { active_sessions: 2, viewers: 3, occupied_sessions: 3, max_sessions: 8 },
    features: {
      compat: true,
      hls_as_ts: false,
      search: true,
      cast: true,
      metrics: true,
      managed_hls: true,
      timeshift: false,
      audio_normalization: { enabled: false, hls: false, live: false },
      broadcasts: true,
      srt: true,
      support_sources: true,
      seeding: true,
      inbound: true,
      adopt_inbound: false,
      port_mapping: true,
      broadcast_catalog_register: false,
      broadcast_key_names: true,
      resolver_relay: false,
    },
    config: {
      listen: {
        http: "0.0.0.0:6878",
        rtmp: "0.0.0.0:1935",
        srt: "0.0.0.0:9000",
        peer: "[::]:8621",
        resolver_relay: null,
      },
      http: { host_check: "default", allowed_hosts_any: false, media_cors_origin_count: 0 },
      sessions: { max_sessions: 8 },
      peers: {
        mode: "public",
        allowed_peer_count: null,
        max_unchoked: 8,
        max_inbound_peers: 64,
        max_inbound_per_stream: 16,
        port_map_backend: "auto",
        port_map_external_port: null,
      },
      cache: {
        type: "memory",
        seed_store_bytes: 134_217_728,
        seed_retention_secs: 45,
        seed_ttl_secs: 300,
        vod_disk_reserve_bytes: 268_435_456,
        descriptor_fallback_entries: 64,
      },
      hls: {
        segment_duration_ms: 5000,
        window_segments: 8,
        history_max_seconds: 0,
        history_max_bytes: 134_217_728,
        history_global_max_bytes: 268_435_456,
      },
      proxy: { mode: "fallback", endpoint_set: true },
      srt: { latency_ms: 120, max_connections: 4, passphrase_set: false },
      resolvers: { count: 0, attester_count: 0, imported_bundle_count: 0 },
      acestream_identity: false,
      support_source_count: supportState.size,
      broadcast_source_count: 1,
      broadcast_profile_count: 0,
      private_descriptors_set: false,
    },
    http_addresses: [
      { interface: "eth0", address: "192.168.1.10", prefix_length: 24, port: 6878 },
      { interface: "priv0", address: "192.168.100.10", prefix_length: 24, port: 6878 },
    ],
    network: {
      mode: "public",
      inbound: {
        enabled: true,
        bound: "[::]:8621",
        accepting: true,
        advertised: true,
        accepted_total: 27,
        reachable: true,
        // Documentation IPv4 so mock GeoIP can assign a country (same as peer flags).
        observed_ip: "203.0.113.24",
        observed_agreeing: 5,
        observed_total: 6,
        cross_check: "match",
      },
      port_mapping: {
        enabled: true,
        backend: "auto",
        state: "mapped",
        protocol: "upnp",
        external_ip: "203.0.113.7",
        external_port: 8621,
        lease_seconds: 3600,
        last_refresh_unix: now - 600,
        expires_unix: now + 3000,
        last_error: "natpmp",
      },
      dht: {
        enabled: true,
        disabled_reason: null,
        cached_nodes: 12,
        bootstrap: "ok",
        lookups_started: 40,
        lookups_in_flight: 1,
        last_response_unix: now - 12,
        last_success_unix: now - 95,
      },
    },
  };
}

const unreachable: MockResponse = {
  status: 502,
  body: {
    error: { code: "engine_unreachable", message: "connection refused" },
  },
};

const notFound: MockResponse = { status: 404, body: "Not Found", contentType: "text/plain" };

function homeEngine(method: string, route: string, now: number): MockResponse | null {
  if (method === "GET") {
    switch (route) {
      case "/engine":
        return { status: 200, body: engineSummary(now) };
      case "/properties":
        return { status: 200, body: mockProperties() };
      case "/support":
        return { status: 200, body: supportList() };
      case "/origin-hls/status":
        return { status: 200, body: { enabled: true, active_sessions: 2 } };
      case "/networks":
        return { status: 200, body: { networks: ["ace", "tvbus"] } };
      case "/network-policy":
        return {
          status: 200,
          body: {
            mode: "public",
            allowed_peer_count: null,
            proxy: {
              mode: "fallback",
              path: "direct",
              udp_trackers: true,
              dht: true,
              inbound_advertised: true,
            },
          },
        };
      case "/healthz":
        return { status: 200, body: "ok", contentType: "text/plain" };
    }
  }
  const support = route.match(/^\/support\/([^/]+)\/(start|stop)$/);
  if (method === "POST" && support) {
    const name = decodeURIComponent(support[1] ?? "");
    if (!supportState.has(name)) {
      return { status: 404, body: { error: { code: "not_found", message: "unknown source" } } };
    }
    const running = support[2] === "start";
    supportState.set(name, running ? "running" : "stopped");
    return { status: 202, body: { running, epoch: 9 } };
  }
  const relay = route.match(/^\/origin-hls\/([^/]+)$/);
  if (method === "DELETE" && relay) {
    return relay[1] === MOCK_RELAY_TOKEN ? { status: 204 } : notFound;
  }
  return null;
}

function olderEngine(method: string, route: string): MockResponse | null {
  if (method !== "GET") return null;
  switch (route) {
    // Predates runtime properties: Settings falls back to the `GET /engine` summary.
    case "/properties":
      return notFound;
    case "/support":
      return { status: 200, body: [] };
    case "/origin-hls/status":
      return { status: 200, body: { enabled: false, active_sessions: 0 } };
    case "/networks":
      return { status: 200, body: { networks: ["ace"] } };
    case "/network-policy":
      return {
        status: 200,
        body: {
          mode: "private",
          allowed_peer_count: 3,
          inbound_peer_connections: false,
          public_discovery: false,
          public_advertising: false,
          proxy: {
            mode: "off",
            path: "direct",
            udp_trackers: true,
            dht: true,
            inbound_advertised: true,
          },
        },
      };
    case "/healthz":
      return { status: 200, body: "ok", contentType: "text/plain" };
  }
  return null;
}

/**
 * Answers an operations route for a mock engine, or returns null so the request falls through
 * (to another mock or a 404).
 */
export function opsMockResponse(
  method: string,
  engineId: string,
  route: string,
  now = Math.floor(Date.now() / 1000),
): MockResponse | null {
  if (engineId === "office" || engineId === "2") return unreachable;
  if (engineId === "nas") return olderEngine(method, route);
  return homeEngine(method, route, now);
}
