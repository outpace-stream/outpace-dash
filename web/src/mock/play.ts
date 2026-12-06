/**
 * Synthetic engine answers for the Play page: the feature flags it reads from `GET /engine`,
 * `GET /search`, `POST /streams/{network}/{id}`, a started stream's status, and the HLS manifest.
 * Dispatched by `answer.ts`; never bundled into the app. Only the placeholder id appears here (see
 * identifier hygiene in AGENTS.md).
 *
 * - `home`: search on; a started stream walks resolving, connecting, buffering, playing over a few
 *   seconds; its manifest answers 503 (HLS not ready), so the player stays in its loading state.
 * - `nas`: search off; every stream is an external HLS origin (409 on start, 502 on the manifest).
 * - `office` (unreachable) and the rest are left to the other mocks.
 */

export const PLACEHOLDER_ID = "0123456789abcdef0123456789abcdef01234567";

export interface MockAnswer {
  status: number;
  body?: unknown;
  /** Defaults to JSON. */
  contentType?: string;
  headers?: Record<string, string>;
}

const started = new Map<string, number>();

/** The `features` fields the Play page reads, merged into each engine's `GET /engine` summary. */
export function playFeatures(engineId: string): Record<string, unknown> | null {
  if (engineId !== "home" && engineId !== "nas") return null;
  return {
    search: engineId === "home",
    cast: false,
    managed_hls: false,
    audio_normalization: { enabled: false, hls: false, live: false },
  };
}

function searchResults(query: string) {
  if (query === "none") return { result: { total: 0, results: [] }, error: null };
  const items = [1, 2, 3].map((n) => ({
    infohash: PLACEHOLDER_ID,
    name: `Synthetic Demo Channel ${n}`,
    categories: n === 2 ? ["sports"] : ["other"],
    bitrate: 1_500_000 * n,
    status: 2,
    availability: 1,
    disabled: n === 3,
  }));
  return {
    result: {
      total: 2,
      results: [
        { name: "Synthetic Demo Channel", items: items.slice(0, 2) },
        { name: "Synthetic Demo Channel 3", items: items.slice(2) },
      ],
    },
    error: null,
  };
}

function phaseAfter(ms: number): string {
  if (ms < 1500) return "resolving";
  if (ms < 3000) return "connecting";
  if (ms < 4500) return "buffering";
  return "playing";
}

function statusBody(id: string, startedAt: number) {
  const phase = phaseAfter(Date.now() - startedAt);
  return {
    network: "ace",
    id,
    phase,
    error: null,
    reason: null,
    stalled: false,
    clients: 0,
    client_list: [],
    peers: phase === "resolving" ? 0 : 4,
    metadata: { title: "Synthetic Demo Channel", bitrate: 2_450_000, categories: ["other"] },
  };
}

function error(status: number, code: string, message: string): MockAnswer {
  return { status, body: { error: { code, message } } };
}

/** The answer for one request, or null when this mock does not handle it (`/engine` included). */
export function mockPlayAnswer(method: string, url: string): MockAnswer | null {
  const [path = "", search = ""] = url.split("?");
  const match = /^\/e\/([a-z0-9-]+)\/(.+)$/.exec(path);
  if (!match) return null;
  const [, engine = "", route = ""] = match;
  if (engine !== "home" && engine !== "nas") return null;
  const origin = engine === "nas";

  if (route === "search" && method === "GET") {
    if (origin) return { status: 404, body: "not found", contentType: "text/plain" };
    const query = new URLSearchParams(search).get("query") ?? "";
    return { status: 200, body: searchResults(query), headers: { "Cache-Control": "no-store" } };
  }

  const stream = /^streams\/ace\/([^/]+?)(\.m3u8|\/status)?$/.exec(route);
  if (!stream) return null;
  const id = decodeURIComponent(stream[1] ?? "");
  const canonical = /^[0-9a-f]{40}$/.test(id) ? `cid:${id}` : id;
  const key = `${engine}/${canonical}`;
  const suffix = stream[2];

  if (suffix === "/status" && method === "GET") {
    const at = started.get(key);
    // Streams this page never started are the Streams monitor mock's.
    return at === undefined ? null : { status: 200, body: statusBody(canonical, at) };
  }
  if (suffix === ".m3u8" && method === "GET") {
    if (origin) {
      return error(
        502,
        "external_redirect",
        "the engine redirected outside itself; the dashboard does not follow or pass on such redirects",
      );
    }
    if (!started.has(key)) started.set(key, Date.now());
    return {
      status: 503,
      body: "HLS output is not ready yet",
      contentType: "text/plain",
      headers: { "Retry-After": "1" },
    };
  }
  if (suffix === undefined && method === "POST") {
    if (origin) return error(409, "origin_hls", "the source is an HLS origin");
    const at = started.get(key);
    const now = Date.now();
    if (at === undefined || Date.now() - at > 60_000) started.set(key, now);
    const body = statusBody(canonical, started.get(key) ?? now);
    return { status: body.phase === "resolving" ? 202 : 200, body };
  }
  return null;
}
