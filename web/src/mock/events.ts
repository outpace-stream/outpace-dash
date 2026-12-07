import { mockAnswer } from "./answer.ts";
import { mockEngines } from "./engines.ts";

interface MockLink {
  state: string;
  mode: string;
  error: string | null;
  /** The server sends a number while it waits to retry, and null otherwise. */
  retry_ms: number | null;
}

/** Link states of the synthetic engines, as the server's `engine_status` reports them. */
const links: Record<string, MockLink> = {
  home: { state: "connected", mode: "sse", error: null, retry_ms: null },
  nas: { state: "unsupported", mode: "poll", error: null, retry_ms: null },
  office: { state: "unreachable", mode: "sse", error: "connection refused", retry_ms: 8000 },
};

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A 200 JSON answer of the engine mock, or null. */
function engineJson(path: string): Json | null {
  const answer = mockAnswer("GET", path);
  return answer?.status === 200 && isObject(answer.body) ? answer.body : null;
}

const route = (engine: string, network: string, id: string, leaf: string) =>
  `/e/${engine}/streams/${encodeURIComponent(network)}/${encodeURIComponent(id)}/${leaf}`;

/**
 * A status as the engine's feed carries it: the mock's status answer plus `download_bps`,
 * `upload_bps` and `outputs`, with a slow wobble on buffer and lag so the charts move.
 */
function feedStatus(engine: string, network: string, id: string, nowMs: number): Json | null {
  const status = engineJson(route(engine, network, id, "status"));
  if (!status) return null;
  const t = nowMs / 1000;
  const out: Json = { ...status };
  const bitrate = typeof status.bitrate === "number" ? status.bitrate : 0;
  out.download_bps = bitrate;
  out.upload_bps = Math.round(bitrate * 0.25 * (1 + 0.3 * Math.sin(t / 7)));
  out.outputs = typeof status.clients === "number" && status.clients > 0 ? ["ts"] : [];
  if (typeof status.buffer_ms === "number") {
    out.buffer_ms = Math.max(0, Math.round(status.buffer_ms * (1 + 0.25 * Math.sin(t / 5))));
  }
  if (isObject(status.lag) && typeof status.lag.head_ms === "number") {
    out.lag = {
      ...status.lag,
      head_ms: Math.max(0, Math.round(status.lag.head_ms * (1 + 0.3 * Math.sin(t / 11)))),
    };
  }
  return out;
}

/** An engine `snapshot`: session counts and the stream list with each stream's live fields. */
function snapshot(engine: string, nowMs: number): Json {
  const summary = engineJson(`/e/${engine}/engine`);
  const list = engineJson(`/e/${engine}/streams`);
  const streams = Array.isArray(list?.streams) ? list.streams.filter(isObject) : [];
  const live = links[engine]?.mode === "sse";
  let download = 0;
  let upload = 0;
  let peers = 0;
  const entries = streams.map((entry) => {
    if (!live) return entry;
    const status =
      typeof entry.network === "string" && typeof entry.id === "string"
        ? feedStatus(engine, entry.network, entry.id, nowMs)
        : null;
    const fields = {
      phase: status?.phase ?? null,
      stalled: status?.stalled === true,
      idle_ms: status?.idle_ms ?? null,
      peers: typeof status?.peers === "number" ? status.peers : 0,
      download_bps: status?.download_bps ?? 0,
      upload_bps: status?.upload_bps ?? 0,
      outputs: status?.outputs ?? [],
    };
    download += Number(fields.download_bps);
    upload += Number(fields.upload_bps);
    peers += fields.peers;
    return { ...entry, ...fields };
  });
  const sessions = isObject(summary?.sessions) ? summary.sessions : {};
  return {
    engine: live
      ? {
          ...sessions,
          peers,
          download_bps: download,
          upload_bps: upload,
          ...(isObject(summary?.traffic) ? { traffic: summary.traffic } : {}),
        }
      : sessions,
    streams: entries,
  };
}

/** The `streams` entries of a `?streams=` query that name an engine with its own feed. */
function requested(url: string): { engine: string; network: string; id: string; key: string }[] {
  const query = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
  const value = new URLSearchParams(query).get("streams") ?? "";
  return value
    .split(",")
    .filter(Boolean)
    .flatMap((entry) => {
      const first = entry.indexOf(":");
      const second = entry.indexOf(":", first + 1);
      if (first < 0 || second < 0) return [];
      const engine = entry.slice(0, first);
      if (links[engine]?.mode !== "sse" || links[engine]?.state !== "connected") return [];
      return [
        {
          engine,
          network: entry.slice(first + 1, second),
          id: entry.slice(second + 1),
          key: entry.slice(first + 1),
        },
      ];
    });
}

/**
 * One synthetic `/api/events` connection, shaped like the server's: `feed_hello`, one
 * `engine_status` per engine and the first `snapshot`s, then every second a `snapshot` of the
 * engine with its own feed (`home`) and a `stream` message for each stream the URL names.
 * `idle` repeats the first data of each message exactly, like an engine where nothing changes.
 */
export function mockFeedSession(url = "/api/events", options: { idle?: boolean } = {}) {
  let id = 1;
  // Idle: every message repeats its first data byte for byte (an engine with nothing changing),
  // which the app's feed client drops as repeats for snapshots.
  const cache = new Map<string, unknown>();
  const once = <T>(key: string, build: () => T): T => {
    if (!options.idle) return build();
    if (!cache.has(key)) cache.set(key, build());
    return cache.get(key) as T;
  };
  const frame = (type: string, data: unknown) =>
    `id: ${id++}\nevent: ${type}\ndata: ${JSON.stringify(data)}\nretry: 3000\n\n`;
  const engines = mockEngines.engines.map((engine) => ({
    engine: engine.id,
    status: links[engine.id] ?? (links.office as MockLink),
    streams: [],
  }));
  const wanted = requested(url);

  const details = (nowMs: number) =>
    wanted
      .map(({ engine, network, id: streamId, key }) => {
        const status = once(`status ${engine} ${key}`, () =>
          feedStatus(engine, network, streamId, nowMs),
        );
        const peers = once(`peers ${engine} ${key}`, () =>
          engineJson(route(engine, network, streamId, "peers")),
        );
        return frame("stream", {
          engine,
          stream: key,
          data: {
            network,
            id: streamId,
            status,
            peers: Array.isArray(peers?.peers) ? peers.peers : [],
          },
        });
      })
      .join("");

  return {
    greeting(nowMs = Date.now()): string {
      let out = frame("feed_hello", {
        heartbeat_ms: 15000,
        retry_ms: 3000,
        engines,
        streams: wanted.map(({ engine, key }) => ({ engine, stream: key, followed: true })),
        ignored: [],
      });
      for (const { engine, status } of engines) {
        out += frame("engine_status", { engine, data: status });
      }
      for (const { engine, status } of engines) {
        if (status.state !== "connected" && status.state !== "unsupported") continue;
        out += frame("snapshot", {
          engine,
          ...(status.mode === "poll" ? { source: "poll" } : {}),
          data: once(`snapshot ${engine}`, () => snapshot(engine, nowMs)),
        });
      }
      return out + details(nowMs);
    },
    /** The once-a-second messages of the engines with their own feed. */
    tick(nowMs = Date.now()): string {
      let out = "";
      for (const { engine, status } of engines) {
        if (status.state === "connected" && status.mode === "sse") {
          out += frame("snapshot", {
            engine,
            data: once(`snapshot ${engine}`, () => snapshot(engine, nowMs)),
          });
        }
      }
      return out + details(nowMs);
    },
  };
}

/** The first frames of a synthetic feed without stream detail. */
export function mockEventFeed(): string {
  return mockFeedSession().greeting();
}
