import { mockEngines } from "./engines.ts";

/** Link states of the synthetic engines, as the server's `engine_status` reports them. */
const links: Record<string, { state: string; mode: string; error: string | null }> = {
  home: { state: "connected", mode: "sse", error: null },
  nas: { state: "unsupported", mode: "poll", error: null },
  office: { state: "unreachable", mode: "sse", error: "connection refused" },
};

/** The first frames of a synthetic `/api/events` feed: `feed_hello`, then one status per engine. */
export function mockEventFeed(): string {
  const engines = mockEngines.engines.map((engine) => ({
    engine: engine.id,
    status: { ...(links[engine.id] ?? links.office), retry_ms: null },
    streams: [],
  }));
  let id = 1;
  const frame = (type: string, data: unknown) =>
    `id: ${id++}\nevent: ${type}\ndata: ${JSON.stringify(data)}\nretry: 3000\n\n`;
  let out = frame("feed_hello", { heartbeat_ms: 15000, retry_ms: 3000, engines, streams: [] });
  for (const { engine, status } of engines) {
    out += frame("engine_status", { engine, data: status });
  }
  return out;
}
