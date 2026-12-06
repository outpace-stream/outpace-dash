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

/** The `streams` list of an engine's `GET /streams`, from the engine mock. */
function streamsOf(engine: string): unknown {
  const answer = mockAnswer("GET", `/e/${engine}/streams`);
  const body = answer?.status === 200 ? answer.body : null;
  return typeof body === "object" && body !== null && "streams" in body ? body.streams : [];
}

/**
 * The first frames of a synthetic `/api/events` feed, shaped like the server's: `feed_hello`,
 * one `engine_status` per engine, then the last `snapshot` of each engine that is followed.
 */
export function mockEventFeed(): string {
  const engines = mockEngines.engines.map((engine) => ({
    engine: engine.id,
    status: links[engine.id] ?? links.office,
    streams: [],
  }));
  let id = 1;
  const frame = (type: string, data: unknown) =>
    `id: ${id++}\nevent: ${type}\ndata: ${JSON.stringify(data)}\nretry: 3000\n\n`;
  let out = frame("feed_hello", {
    heartbeat_ms: 15000,
    retry_ms: 3000,
    engines,
    streams: [],
    ignored: [],
  });
  for (const { engine, status } of engines) {
    out += frame("engine_status", { engine, data: status });
  }
  for (const { engine, status } of engines) {
    if (status?.state !== "connected" && status?.state !== "unsupported") continue;
    const data = { engine: { active_sessions: 1, viewers: 1 }, streams: streamsOf(engine) };
    out += frame("snapshot", {
      engine,
      ...(status.mode === "poll" ? { source: "poll" } : {}),
      data,
    });
  }
  return out;
}
