/**
 * Synthetic engine answers behind the proxy (`/e/{engine}/...`) for development, screenshots
 * and tests. Never bundled into the app. Ids use the synthetic placeholder only; titles are
 * plainly made up.
 */

const PLACEHOLDER = "0123456789abcdef0123456789abcdef01234567";
/** The engine wiki's synthetic TVBus address, without its scheme. */
export const TVBUS_PLACEHOLDER = "12R813tVL89596Gs7ZZzu69PJGfA1ayFy9S9nbRBXKtr5iJpZGo";

export interface MockStream {
  network: string;
  id: string;
  title: string | null;
  advertisedBitrate: number | null;
  viewers: { address: string; sinceAgo: number }[];
  status: Record<string, unknown>;
  /** Bytes per second added to `uploaded`, so a derived upload rate shows. */
  uploadRate: number;
}

/** `behindLive` is left out for engines older than v1.8.0, which do not send the field. */
const recovery = (reconnects: number, upstreams: number, behindLive?: number) => ({
  upstream_reconnects: reconnects,
  stale_teardowns: 0,
  skipped_evicted_gaps: reconnects > 0 ? 1 : 0,
  ...(behindLive === undefined ? {} : { skipped_behind_live: behindLive }),
  signature_rejects: 0,
  active_upstreams: upstreams,
});

const homeStreams: MockStream[] = [
  {
    network: "ace",
    id: `cid:${PLACEHOLDER}`,
    title: "Synthetic channel A",
    advertisedBitrate: 6_100_000,
    viewers: [
      { address: "192.168.1.20", sinceAgo: 2_520 },
      { address: "192.168.1.31", sinceAgo: 610 },
      { address: "172.18.0.3", sinceAgo: 95 },
    ],
    uploadRate: 640_000,
    status: {
      phase: "playing",
      peers: 28,
      peers_served: 9,
      bitrate: 23_200_000,
      buffer_ms: 9_200,
      stalled: false,
      idle_ms: 40,
      lag: {
        head: 1206,
        request_head: 1208,
        cursor: 1203,
        head_pieces: 3,
        request_pieces: 5,
        head_ms: 4_500,
      },
      livepos: {
        pos: 1203,
        last: 1208,
        head: 1206,
        live_first: 1100,
        live_last: 1206,
        buffer_pieces: 9,
        buffer_complete: true,
      },
      recovery: recovery(0, 6, 0),
      normalization: null,
      resolution: { source: "catalog", namespace: "acestream", saved_age_s: null },
      network_path: "direct",
    },
  },
  {
    network: "ace",
    id: `ih:${PLACEHOLDER}`,
    title: "Synthetic channel B with a rather long descriptive title",
    advertisedBitrate: 3_400_000,
    viewers: [{ address: "192.168.1.44", sinceAgo: 75 }],
    uploadRate: 90_000,
    status: {
      phase: "playing",
      peers: 6,
      peers_served: 2,
      bitrate: 3_280_000,
      buffer_ms: 1_400,
      stalled: false,
      idle_ms: 300,
      lag: {
        head: 880,
        request_head: 884,
        cursor: 860,
        head_pieces: 20,
        request_pieces: 24,
        head_ms: 41_000,
      },
      recovery: recovery(3, 2, 4),
      normalization: { generation: 2, state: "recovering", failure: null },
      resolution: { source: "catalog", namespace: "btih", saved_age_s: 5_400 },
      network_path: "direct",
    },
  },
  {
    // TVBus streams report no title, resolution or advertised bitrate.
    network: "tvbus",
    id: TVBUS_PLACEHOLDER,
    title: null,
    advertisedBitrate: null,
    viewers: [{ address: "192.168.1.52", sinceAgo: 330 }],
    uploadRate: 45_000,
    status: {
      phase: "playing",
      peers: 3,
      peers_served: 2,
      bitrate: 4_200_000,
      buffer_ms: 5_000,
      stalled: false,
      idle_ms: 60,
      lag: {
        head: 1_230,
        request_head: 1_215,
        cursor: 1_200,
        head_pieces: 30,
        request_pieces: 15,
        head_ms: 15_000,
      },
      recovery: recovery(0, 3, 0),
      normalization: null,
      resolution: null,
      network_path: "direct",
    },
  },
  {
    network: "ace",
    id: "demo-broadcast",
    title: null,
    advertisedBitrate: null,
    viewers: [],
    uploadRate: 0,
    status: {
      phase: "resolving",
      peers: 0,
      network_path: "direct",
    },
  },
];

const nasStreams: MockStream[] = [
  {
    network: "ace",
    id: `cid:${PLACEHOLDER}`,
    title: "Synthetic channel A",
    advertisedBitrate: 6_100_000,
    viewers: [{ address: "10.0.0.8", sinceAgo: 30 }],
    uploadRate: 0,
    status: {
      phase: "failed",
      error: { code: "no_peers", message: "no peer is sharing this stream" },
      peers: 0,
      network_path: "direct",
    },
  },
  {
    // NAS runs in private peer mode: its peers list carries no addresses.
    network: "ace",
    id: `ih:${PLACEHOLDER}`,
    title: "Synthetic channel C",
    advertisedBitrate: 2_500_000,
    viewers: [],
    uploadRate: 0,
    status: {
      phase: "playing",
      peers: 3,
      peers_served: 0,
      bitrate: 2_480_000,
      buffer_ms: 6_000,
      stalled: false,
      idle_ms: 120,
      recovery: recovery(0, 3),
      normalization: null,
      resolution: { source: "catalog", namespace: "btih", saved_age_s: null },
      network_path: "direct",
    },
  },
];

export const mockStreamsByEngine: Record<string, MockStream[]> = {
  home: homeStreams,
  nas: nasStreams,
};

const memory: Record<string, number | null> = { home: 212_000_000, nas: null };

function viewerList(stream: MockStream, nowS: number) {
  return stream.viewers.map((viewer) => ({
    address: viewer.address,
    since: Math.floor(nowS - viewer.sinceAgo),
  }));
}

function metadata(stream: MockStream) {
  return { title: stream.title, bitrate: stream.advertisedBitrate, categories: ["synthetic"] };
}

/** Engines that report `traffic` totals (newer releases); `nas` predates them. */
const reportsTraffic: Record<string, boolean> = { home: true, nas: false };

function trafficKind(downloaded: number, uploaded: number, down: number, up: number) {
  return { downloaded, uploaded, download_rate: down, upload_rate: up };
}

/**
 * `traffic` as an engine reports it: played streams' download follows their status bitrates (with
 * the same wobble), broadcasts match the broadcast mock's `my-channel`, and a support source
 * seeds a little. `total` is the sum of the three kinds.
 */
export function mockTraffic(streams: MockStream[], nowS: number) {
  const wobble = 1 + 0.15 * Math.sin(nowS / 9);
  const playedDown = Math.round(
    streams.reduce(
      (sum, stream) =>
        sum + (typeof stream.status.bitrate === "number" ? stream.status.bitrate / 8 : 0),
      0,
    ) * wobble,
  );
  const playedUp = streams.reduce((sum, stream) => sum + stream.uploadRate, 0);
  const elapsed = nowS % 86_400;
  const played = trafficKind(
    Math.floor(playedDown * elapsed),
    Math.floor(playedUp * elapsed),
    playedDown,
    playedUp,
  );
  const seeding = trafficKind(
    Math.floor(310_000 * elapsed),
    Math.floor(120_000 * elapsed),
    310_000,
    Math.round(120_000 * (1 + 0.3 * Math.sin(nowS / 13))),
  );
  const broadcast = trafficKind(1_843_200_000, 224_395_264, 765_000, 810_000);
  const kinds = [played, seeding, broadcast];
  const total = (key: keyof typeof played) => kinds.reduce((sum, kind) => sum + kind[key], 0);
  return {
    played,
    seeding,
    broadcast,
    total: trafficKind(
      total("downloaded"),
      total("uploaded"),
      total("download_rate"),
      total("upload_rate"),
    ),
  };
}

function engineSummary(engineId: string, streams: MockStream[], nowS: number) {
  const viewers = streams.reduce((sum, stream) => sum + stream.viewers.length, 0);
  return {
    version: engineId === "home" ? "1.5.0" : "1.4.2",
    uptime_seconds: 273_600,
    memory: {
      allocator: memory[engineId] === null ? "system" : "jemalloc",
      resident: memory[engineId],
    },
    sessions: {
      active_sessions: streams.length,
      viewers,
      occupied_sessions: streams.length,
      max_sessions: engineId === "home" ? 8 : null,
    },
    features: {},
    ...(reportsTraffic[engineId] ? { traffic: mockTraffic(streams, nowS) } : {}),
  };
}

export interface MockAnswer {
  status: number;
  body?: unknown;
}

/**
 * Answers one proxied engine request, or null when the path is not an engine route. `office`
 * is unreachable (the proxy's 502 shape); other unknown engines are not configured (404).
 */
export function mockEngineAnswer(
  method: string,
  rawPath: string,
  nowMs = Date.now(),
): MockAnswer | null {
  const path = rawPath.split("?")[0] ?? "";
  if (!path.startsWith("/e/")) return null;
  const [engineId, ...route] = path.slice(3).split("/").map(decodeURIComponent);
  if (engineId === "office") {
    return {
      status: 502,
      body: { error: { code: "engine_unreachable", message: "connection refused" } },
    };
  }
  const streams = engineId ? mockStreamsByEngine[engineId] : undefined;
  if (!streams) {
    return { status: 404, body: { error: { code: "unknown_engine", message: "unknown engine" } } };
  }
  const nowS = nowMs / 1000;

  if (method === "GET" && route.length === 1 && route[0] === "engine") {
    return { status: 200, body: engineSummary(engineId ?? "", streams, nowS) };
  }
  if (route[0] !== "streams") return { status: 404 };
  if (method === "GET" && route.length === 1) {
    return {
      status: 200,
      body: {
        streams: streams.map((stream) => ({
          network: stream.network,
          id: stream.id,
          clients: stream.viewers.length,
          client_list: viewerList(stream, nowS),
          metadata: metadata(stream),
        })),
      },
    };
  }
  const stream = streams.find((s) => s.network === route[1] && s.id === route[2]);
  if (method === "DELETE" && route.length === 3) return { status: stream ? 204 : 404 };
  if (method === "GET" && route.length === 4 && route[3] === "status" && stream) {
    const running = stream.status.phase === "playing";
    return {
      status: 200,
      body: {
        network: stream.network,
        id: stream.id,
        reason: null,
        error: null,
        stalled: false,
        idle_ms: null,
        clients: stream.viewers.length,
        client_list: viewerList(stream, nowS),
        ...(running
          ? {
              occupied_sessions: streams.length,
              max_sessions: engineId === "home" ? 8 : null,
              uploaded: Math.floor(stream.uploadRate * (nowS % 86_400)),
              livepos: null,
              metadata: metadata(stream),
            }
          : {}),
        ...stream.status,
        // A gentle wobble so the sparklines have something to draw.
        ...(typeof stream.status.bitrate === "number"
          ? { bitrate: Math.round(stream.status.bitrate * (1 + 0.15 * Math.sin(nowS / 9))) }
          : {}),
      },
    };
  }
  return { status: 404 };
}
