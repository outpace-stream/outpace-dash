/**
 * Maps the merged event feed onto the Overview's data: engine `snapshot`s become stream
 * lists and session counts, `stream` messages become statuses and peer lists. The monitor writes
 * them into the same query cache its polling fills, so every view reads one source and polling
 * resumes from fresh data when the feed drops.
 */

import type { EngineLink, FeedConnection } from "@/lib/event-feed";
import { type Peer, parsePeers } from "@/lib/peers";
import {
  type EngineSummary,
  parseStatus,
  parseStreamList,
  parseTraffic,
  type StreamEntry,
  type StreamStatus,
  streamKey,
  withUploadRate,
} from "@/lib/streams";

/** Detail older than this no longer counts as live: the stream is polled again. */
export const LIVE_TIMEOUT_MS = 3_500;
/** The engine's own limit on streams with detail per subscription. */
export const ENGINE_DETAIL_LIMIT = 8;
/** The dashboard server's limit per browser. */
export const FEED_DETAIL_LIMIT = 32;

type Json = Record<string, unknown>;

function obj(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Whether the dashboard server follows this engine through its own `/events` (not the server's
 * polling fallback) and the browser's feed is open.
 */
export function engineStreams(connection: FeedConnection, link: EngineLink | undefined): boolean {
  return connection === "open" && link?.state === "connected" && link.mode === "sse";
}

/** The feed's `<engine>:<network>:<id>` key for a stream. */
export function feedKey(entry: Pick<StreamEntry, "engineId" | "network" | "id">): string {
  return `${entry.engineId}:${entry.network}:${entry.id}`;
}

/** The monitor's row key for a `stream` message (`stream` is `<network>:<id>` as requested). */
export function rowKeyOf(engine: string, stream: string | null): string | null {
  if (stream === null) return null;
  const split = stream.indexOf(":");
  if (split <= 0) return null;
  return streamKey(engine, stream.slice(0, split), stream.slice(split + 1));
}

/**
 * The streams to ask the feed for detail on: rows of live engines in list order, at most
 * {@link ENGINE_DETAIL_LIMIT} per engine and {@link FEED_DETAIL_LIMIT} in all. The order is
 * stable (row order) so selecting a stream does not reopen the feed; the selected stream moves
 * to the front only when its engine has more rows than the limit.
 */
export function detailKeys(
  entries: readonly Pick<StreamEntry, "engineId" | "network" | "id" | "key">[],
  selected: string | null,
  live: (engineId: string) => boolean,
): string[] {
  const perEngine = new Map<string, (typeof entries)[number][]>();
  for (const entry of entries) {
    if (!live(entry.engineId)) continue;
    const list = perEngine.get(entry.engineId) ?? [];
    list.push(entry);
    perEngine.set(entry.engineId, list);
  }
  const out: string[] = [];
  for (const list of perEngine.values()) {
    let chosen = list.slice(0, ENGINE_DETAIL_LIMIT);
    const pick = list.find((entry) => entry.key === selected);
    if (pick && !chosen.includes(pick)) {
      chosen = [pick, ...list.filter((entry) => entry !== pick).slice(0, ENGINE_DETAIL_LIMIT - 1)];
    }
    out.push(...chosen.map(feedKey));
  }
  return out.slice(0, FEED_DETAIL_LIMIT);
}

/** An engine `snapshot`'s stream list, as `GET /streams` would give it. */
export function listFromSnapshot(data: unknown, engineId: string): StreamEntry[] | null {
  try {
    return parseStreamList(data, engineId);
  } catch {
    return null;
  }
}

/**
 * Merges a snapshot's session counts over the last `/engine` answer. The snapshot has no memory,
 * version, uptime or features, so those keep their last polled values.
 */
export function summaryFromSnapshot(
  previous: EngineSummary | null | undefined,
  data: unknown,
): EngineSummary | null {
  const engine = obj(obj(data)?.engine);
  if (!engine) return previous ?? null;
  const base: EngineSummary = previous ?? {
    version: null,
    uptimeSeconds: null,
    activeSessions: null,
    viewers: null,
    occupiedSessions: null,
    maxSessions: null,
    memoryResident: null,
    cast: null,
    broadcasts: null,
    traffic: null,
  };
  return {
    ...base,
    activeSessions: num(engine.active_sessions) ?? base.activeSessions,
    viewers: num(engine.viewers) ?? base.viewers,
    occupiedSessions: num(engine.occupied_sessions) ?? base.occupiedSessions,
    // `null` means unlimited here, so it is taken as sent.
    maxSessions: "max_sessions" in engine ? num(engine.max_sessions) : base.maxSessions,
    traffic: parseTraffic(engine.traffic) ?? base.traffic,
  };
}

/**
 * A status from the feed (the body of the status route). Rates come from `download_bps` and
 * `upload_bps` (bits per second) when present; an engine without them gets the upload rate
 * derived from the `uploaded` counter, as polling does.
 */
export function statusFromFeed(
  body: unknown,
  fetchedAt: number,
  previous?: StreamStatus | null,
): StreamStatus {
  const item = obj(body);
  const status = parseStatus(body, fetchedAt);
  const download = num(item?.download_bps);
  const upload = num(item?.upload_bps);
  const withDownload =
    status.bitrate === null && download !== null ? { ...status, bitrate: download } : status;
  if (upload !== null) return { ...withDownload, uploadRate: upload / 8 };
  return withUploadRate(previous ?? undefined, withDownload);
}

export interface StreamDetail {
  /** The row key, `{engine}/{network}/{id}`. */
  key: string;
  network: string;
  id: string;
  /** Null when the stream has no status (ended, or never started). */
  status: unknown | null;
  peers: Peer[];
}

/** A `stream` message's data. */
export function parseStreamDetail(
  engine: string,
  stream: string | null,
  data: unknown,
): StreamDetail | null {
  const key = rowKeyOf(engine, stream);
  const item = obj(data);
  if (!key || !item || stream === null) return null;
  const split = stream.indexOf(":");
  return {
    key,
    network: stream.slice(0, split),
    id: stream.slice(split + 1),
    status: obj(item.status),
    peers: parsePeers(item),
  };
}
