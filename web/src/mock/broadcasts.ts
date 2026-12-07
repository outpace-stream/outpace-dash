/**
 * Synthetic broadcast routes behind the proxy (`/e/{engine}/broadcast...`, `/broadcasts` and
 * `/engine`) for development, screenshots and tests. Stateful per process so create, source,
 * register and delete flows can be exercised. Never bundled into the app. Ids use the synthetic
 * placeholder only; names are plainly made up.
 */

const PLACEHOLDER = "0123456789abcdef0123456789abcdef01234567";
const KEY = "0123456789abcdef".repeat(4);

export interface MockAnswer {
  status: number;
  body?: unknown;
}

interface MockSource {
  state: string;
  attempts: number;
  last_error: string | null;
  retry_in_ms: number | null;
}

interface MockBroadcast {
  name: string;
  catalog_content_id: string | null;
  key_name: string | null;
  ingest: string | null;
  source: MockSource | null;
  catalog: string;
  peers: MockPeer[];
  /** Synthetic traffic: received and served bytes, rates, and producer uptime. */
  traffic?: {
    ingested: number;
    uploaded: number;
    ingestRate: number | null;
    uploadRate: number | null;
    ingestingMs: number;
  };
}

interface MockPeer {
  address: string | null;
  client: { version: string; platform: string } | null;
  peer_interested: boolean;
  am_choking: boolean;
  uploaded: number;
  upload_rate: number | null;
  connected_ms: number;
}

/** Documentation-range addresses (RFC 5737), never real peers. */
const SERVED: MockPeer[] = [
  {
    address: "203.0.113.24",
    client: { version: "3020000", platform: "0" },
    peer_interested: true,
    am_choking: false,
    uploaded: 182_452_224,
    upload_rate: 412_000,
    connected_ms: 1_284_000,
  },
  {
    address: "198.51.100.7",
    client: { version: "3011700", platform: "1" },
    peer_interested: true,
    am_choking: false,
    uploaded: 41_943_040,
    upload_rate: 398_500,
    connected_ms: 312_000,
  },
  {
    address: null,
    client: null,
    peer_interested: true,
    am_choking: true,
    uploaded: 0,
    upload_rate: null,
    connected_ms: 900,
  },
];

function seed(): Map<string, MockBroadcast> {
  const items: MockBroadcast[] = [
    {
      name: "backup-feed",
      catalog_content_id: null,
      key_name: null,
      ingest: "pull",
      source: { state: "backoff", attempts: 4, last_error: "upstream_eof", retry_in_ms: 950 },
      catalog: "off",
      peers: [],
    },
    {
      name: "my-channel",
      catalog_content_id: PLACEHOLDER,
      key_name: `key:${KEY}/my-channel`,
      ingest: "pull",
      source: { state: "streaming", attempts: 1, last_error: null, retry_in_ms: null },
      catalog: "registered",
      peers: SERVED,
      traffic: {
        ingested: 1_843_200_000,
        uploaded: 224_395_264,
        ingestRate: 765_000,
        uploadRate: 810_000,
        ingestingMs: 9_252_000,
      },
    },
    {
      name: "studio.test_2",
      catalog_content_id: null,
      key_name: null,
      ingest: null,
      source: null,
      catalog: "off",
      peers: [],
    },
    {
      name: "synthetic-origin",
      catalog_content_id: null,
      key_name: null,
      ingest: "rtmp",
      source: null,
      catalog: "pending",
      peers: [],
      traffic: {
        ingested: 52_428_800,
        uploaded: 0,
        ingestRate: null,
        uploadRate: null,
        ingestingMs: 42_000,
      },
    },
  ];
  return new Map(items.map((item) => [item.name, item]));
}

let store = new Map<string, Map<string, MockBroadcast>>([["home", seed()]]);

/** Restores the synthetic broadcasts (tests call it between cases). */
export function resetMockBroadcasts() {
  store = new Map([["home", seed()]]);
}

/** Engine summaries: `home` broadcasts with RTMP and SRT, `nas` has broadcasting off. */
const summaries: Record<string, unknown> = {
  home: {
    version: "1.5.0",
    features: { broadcasts: true, srt: true, broadcast_catalog_register: false },
    config: {
      listen: {
        http: "0.0.0.0:6878",
        rtmp: "0.0.0.0:1935",
        srt: "0.0.0.0:9000",
        peer: "0.0.0.0:8621",
        resolver_relay: null,
      },
    },
  },
  nas: {
    version: "1.4.2",
    features: { broadcasts: false, srt: false },
    config: { listen: { http: "0.0.0.0:6878", rtmp: null, srt: null, peer: null } },
  },
};

const NAME = /^[A-Za-z0-9._-]{1,64}$/;
const error = (status: number, code: string): MockAnswer => ({ status, body: { error: { code } } });

function item(b: MockBroadcast) {
  return {
    name: b.name,
    content_id: PLACEHOLDER,
    infohash: PLACEHOLDER,
    catalog_content_id: b.catalog_content_id,
    key_name: b.key_name,
    state: b.ingest ? "ingesting" : "idle",
    ingest: b.ingest,
    source: b.source,
    catalog: b.catalog,
    peers: b.peers.length,
    ingesting_ms: b.ingest && b.traffic ? b.traffic.ingestingMs : null,
    ingested: b.traffic?.ingested ?? 0,
    uploaded: b.traffic?.uploaded ?? 0,
    ingest_rate: b.traffic?.ingestRate ?? null,
    upload_rate: b.traffic?.uploadRate ?? null,
  };
}

function identity(b: MockBroadcast) {
  return {
    name: b.name,
    content_id: PLACEHOLDER,
    infohash: PLACEHOLDER,
    catalog_content_id: b.catalog_content_id,
    key_name: b.key_name,
  };
}

function fresh(name: string): MockBroadcast {
  return {
    name,
    catalog_content_id: null,
    key_name: null,
    ingest: null,
    source: null,
    catalog: "off",
    peers: [],
  };
}

/** Private, loopback or link-local literal hosts, which the engine refuses by default. */
function blockedHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|localhost$|\[)/.test(host);
  } catch {
    return false;
  }
}

/**
 * Answers a proxied broadcast route, or null when the request is not one (so other mocks can).
 * `body` is the request body text, when the caller has it.
 */
export function mockBroadcastAnswer(method: string, url: string, body?: string): MockAnswer | null {
  const match = /^\/e\/([^/?]+)\/([^?]*)/.exec(url);
  if (!match) return null;
  const engineId = decodeURIComponent(match[1] as string);
  const route = (match[2] as string).split("/").map(decodeURIComponent);
  const isBroadcastRoute = route[0] === "broadcasts" || route[0] === "broadcast";
  const isEngine = route.length === 1 && route[0] === "engine";
  if (!isBroadcastRoute && !isEngine) return null;
  if (engineId === "office") return error(502, "engine_unreachable");

  if (isEngine) {
    if (method !== "GET") return null;
    return summaries[engineId] ? { status: 200, body: summaries[engineId] } : null;
  }

  const broadcasts = store.get(engineId);
  if (!broadcasts) return error(404, "broadcasts_disabled");

  if (route[0] === "broadcasts" && route.length === 1 && method === "GET") {
    const list = [...broadcasts.values()].sort((a, b) => a.name.localeCompare(b.name));
    return { status: 200, body: { broadcasts: list.map(item) } };
  }
  if (route[0] !== "broadcast" || route.length < 2) return null;
  const name = route[1] as string;
  if (!NAME.test(name) || name === "." || name === "..") return error(400, "invalid_name");
  const existing = broadcasts.get(name);
  const sub = route.slice(2).join("/");

  if (sub === "" && method === "PUT") {
    if (existing?.ingest) return error(409, "producer_conflict");
    const created = existing ?? fresh(name);
    broadcasts.set(name, created);
    return { status: 200, body: identity(created) };
  }
  if (sub === "" && method === "DELETE") {
    broadcasts.delete(name);
    return { status: 204 };
  }
  if (sub === "source") {
    if (method === "GET") {
      return existing?.source
        ? { status: 200, body: { name, source: existing.source } }
        : error(404, "source_not_found");
    }
    if (method === "DELETE") {
      if (existing?.source) {
        existing.source = null;
        if (existing.ingest === "pull") existing.ingest = null;
      }
      return { status: 204 };
    }
    if (method === "PUT") {
      let config: { url?: unknown } = {};
      try {
        config = body ? (JSON.parse(body) as { url?: unknown }) : {};
      } catch {
        return error(400, "invalid_source_config");
      }
      if (typeof config.url === "string" && blockedHost(config.url)) {
        return error(400, "source_address_blocked");
      }
      if (existing?.source) return error(409, "source_conflict");
      if (existing?.ingest) return error(409, "producer_conflict");
      const target = existing ?? fresh(name);
      target.ingest = "pull";
      target.source = { state: "connecting", attempts: 1, last_error: null, retry_in_ms: null };
      broadcasts.set(name, target);
      return { status: 202, body: { ...identity(target), source: target.source } };
    }
  }
  if (sub === "register" && method === "POST") {
    if (!existing) return error(404, "broadcast_not_found");
    if (existing.catalog === "registered") {
      return { status: 200, body: { name, catalog_content_id: existing.catalog_content_id } };
    }
    existing.catalog = "pending";
    return { status: 202, body: { name, catalog_content_id: null } };
  }
  if (sub === "peers" && method === "GET") {
    if (!existing) return error(404, "broadcast_not_found");
    return { status: 200, body: { name, peers: existing.peers } };
  }
  if (sub === "key-name" && method === "GET") {
    if (!existing) return error(404, "broadcast_not_found");
    if (!existing.key_name) return error(404, "key_name_not_configured");
    return {
      status: 200,
      body: {
        name,
        key_name: existing.key_name,
        route_id: existing.key_name.replace("/", "~"),
        publishing: true,
        seq: 1796083200,
        published_at: 1796083203,
        acknowledged: 8,
        error: null,
      },
    };
  }
  return null;
}
