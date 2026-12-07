import {
  notifyManager,
  type QueryClient,
  useMutation,
  useQueries,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { type EngineApiError, engineUrl, getEngineJson, killStream } from "@/lib/engine-api";
import type { Engine } from "@/lib/engines";
import { type FeedMessage, useEventFeed } from "@/lib/event-feed";
import {
  detailKeys,
  engineStreams,
  LIVE_TIMEOUT_MS,
  listFromSnapshot,
  parseStreamDetail,
  statusFromFeed,
  summaryFromSnapshot,
} from "@/lib/live-feed";
import {
  computeTotals,
  type EngineSummary,
  type MonitorTotals,
  parseEngineSummary,
  parseStatus,
  parseStreamList,
  type StreamEntry,
  type StreamStatus,
  withUploadRate,
} from "@/lib/streams";

/** Stream lists and per-stream statuses. */
export const LIST_INTERVAL_MS = 3_000;
/** The selected stream's status. */
export const SELECTED_INTERVAL_MS = 2_000;
/**
 * A failing engine's list is retried this often, and its other queries pause, so unreachable
 * engines cannot tie up the browser's six HTTP/1.1 connections per origin.
 */
export const FAILING_INTERVAL_MS = 15_000;
/** `/engine` while the feed is live: only memory, version and features still need it. */
export const FEED_SUMMARY_INTERVAL_MS = 30_000;
/** Consecutive failed list polls before an engine's last known streams are dropped. */
export const DROP_AFTER_FAILURES = 2;
/**
 * Polling uses TanStack Query's default `refetchIntervalInBackground: false`, so a hidden tab
 * sends nothing until it is visible again.
 */

export const streamsKey = (engineId: string) => ["engine", engineId, "streams"] as const;
export const summaryKey = (engineId: string) => ["engine", engineId, "summary"] as const;
export const statusKey = (engineId: string, network: string, id: string) =>
  ["engine", engineId, "status", network, id] as const;
export const peersKey = (engineId: string, network: string, id: string) =>
  ["engine", engineId, "peers", network, id] as const;

/**
 * Fetches one status and derives its upload rate from the sample already in the cache. A 404
 * (the stream ended between the list poll and this one) reads as null, not as an error.
 */
export async function fetchStatus(
  client: QueryClient,
  entry: Pick<StreamEntry, "engineId" | "network" | "id">,
  signal?: AbortSignal,
): Promise<StreamStatus | null> {
  const body = await getEngineJson(
    engineUrl(entry.engineId, "streams", entry.network, entry.id, "status"),
    {
      signal,
      allowNotFound: true,
    },
  );
  if (body === null) return null;
  const previous = client.getQueryData<StreamStatus | null>(
    statusKey(entry.engineId, entry.network, entry.id),
  );
  return withUploadRate(previous ?? undefined, parseStatus(body, Date.now()));
}

export interface StreamRow {
  entry: StreamEntry;
  engine: Engine;
  /** Undefined while loading; null when the stream ended before its status was read. */
  status: StreamStatus | null | undefined;
  statusError: Error | null;
  /** The engine's last list poll failed: this row is its last known state. */
  stale: boolean;
  /** Status and peers arrive on the event feed (not polled) right now. */
  live: boolean;
}

export interface EngineState {
  engine: Engine;
  /** The stream list failed: the engine is unreachable or refused. */
  error: Error | null;
  /** Failed once: its last known streams are still listed, marked stale. */
  stale: boolean;
  /** Consecutive failed list polls; 0 while it answers. */
  failures: number;
  loading: boolean;
  summary: EngineSummary | null;
  /** `/engine` has not answered yet, so its feature flags are unknown. */
  summaryPending: boolean;
  /** The stream list and session counts arrive on the event feed (not polled) right now. */
  live: boolean;
}

export interface Monitor {
  engines: EngineState[];
  rows: StreamRow[];
  totals: MonitorTotals;
  /** No engine has answered its stream list yet. */
  loading: boolean;
  /** Client time of the newest answer of any query, for sampling totals once per poll. */
  updatedAt: number;
}

/**
 * Feed freshness: when each engine's last snapshot and each stream's last detail arrived, and
 * the message listeners that write them into the query cache.
 */
function useFeedData(engines: Engine[]) {
  const client = useQueryClient();
  // A holder of its own with no streams: when the detail list below changes, its holder is
  // released and retained again, and this one keeps the connection open in between.
  const feed = useEventFeed();
  const state = feed;
  const seen = useRef({ engines: new Map<string, number>(), streams: new Map<string, number>() });
  const [now, setNow] = useState(() => Date.now());
  const ids = engines.map((engine) => engine.id).join(",");

  useEffect(() => {
    const inScope = new Set(ids.split(","));
    /**
     * Writes feed data into the cache. A poll still in flight (it started before the feed took
     * over) is cancelled first: its answer is older and would otherwise overwrite this.
     */
    const write = <T>(key: readonly unknown[], update: T | ((previous: T | undefined) => T)) => {
      if (client.getQueryState(key)?.fetchStatus === "fetching") {
        void client
          .cancelQueries({ queryKey: key, exact: true })
          .then(() => client.setQueryData<T>(key, update));
      } else {
        client.setQueryData<T>(key, update);
      }
    };
    const forget = (engine: string) => {
      seen.current.engines.delete(engine);
      for (const key of seen.current.streams.keys()) {
        if (key.startsWith(`${engine}/`)) seen.current.streams.delete(key);
      }
      setNow(Date.now());
    };
    const onSnapshot = (message: FeedMessage) => {
      const engine = message.engine;
      // A polled engine is polled by the browser itself (see the README).
      if (!engine || message.polled || !inScope.has(engine)) return;
      const list = listFromSnapshot(message.data, engine);
      if (!list) return;
      const at = Date.now();
      seen.current.engines.set(engine, at);
      notifyManager.batch(() => {
        write(streamsKey(engine), list);
        write<EngineSummary | null>(summaryKey(engine), (previous) =>
          summaryFromSnapshot(previous, message.data),
        );
      });
    };
    const onStream = (message: FeedMessage) => {
      const engine = message.engine;
      if (!engine || message.polled || !inScope.has(engine)) return;
      const detail = parseStreamDetail(engine, message.stream, message.data);
      if (!detail) return;
      const at = Date.now();
      seen.current.streams.set(detail.key, at);
      const key = statusKey(engine, detail.network, detail.id);
      notifyManager.batch(() => {
        write<StreamStatus | null>(key, (previous) =>
          detail.status === null ? null : statusFromFeed(detail.status, at, previous),
        );
        write(peersKey(engine, detail.network, detail.id), {
          state: "peers",
          peers: detail.peers,
        });
      });
    };
    const onLink = (message: FeedMessage) => {
      if (!message.engine) return;
      const data = message.data as { state?: unknown } | null;
      if (message.type === "engine_removed" || data?.state !== "connected") forget(message.engine);
    };
    /** Drops the detail of `engine`'s streams that the server does not follow (any more). */
    const unfollow = (engine: string, followed: (stream: string) => boolean) => {
      let changed = false;
      for (const key of seen.current.streams.keys()) {
        const prefix = `${engine}/`;
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length);
        const split = rest.indexOf("/");
        if (!followed(`${rest.slice(0, split)}:${rest.slice(split + 1)}`)) {
          seen.current.streams.delete(key);
          changed = true;
        }
      }
      if (changed) setNow(Date.now());
    };
    // `feed_hello` says which requested streams the server follows; `engine_streams` lists an
    // engine's followed streams whenever that changes (other tabs can crowd ours out). A stream
    // the server does not follow is polled at once instead of after the live timeout.
    const onHello = (message: FeedMessage) => {
      const streams = (message.data as { streams?: unknown } | null)?.streams;
      if (!Array.isArray(streams)) return;
      const notFollowed = new Map<string, Set<string>>();
      for (const entry of streams) {
        const item = entry as { engine?: unknown; stream?: unknown; followed?: unknown } | null;
        if (typeof item?.engine !== "string" || typeof item.stream !== "string") continue;
        if (item.followed !== false) continue;
        const set = notFollowed.get(item.engine) ?? new Set<string>();
        set.add(item.stream);
        notFollowed.set(item.engine, set);
      }
      for (const [engine, set] of notFollowed) unfollow(engine, (stream) => !set.has(stream));
    };
    const onEngineStreams = (message: FeedMessage) => {
      const streams = (message.data as { streams?: unknown } | null)?.streams;
      if (!message.engine || !Array.isArray(streams)) return;
      const followed = new Set(streams.filter((key): key is string => typeof key === "string"));
      unfollow(message.engine, (stream) => followed.has(stream));
    };
    const stops = [
      feed.on("snapshot", onSnapshot),
      feed.on("stream", onStream),
      feed.on("engine_status", onLink),
      feed.on("engine_removed", onLink),
      feed.on("feed_hello", onHello),
      feed.on("engine_streams", onEngineStreams),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [feed, client, ids]);

  // Silence ends liveness even without a message saying so: re-check once a second while an
  // engine in scope is followed through the feed (no timer when every engine is polled).
  const following = engines.some((engine) =>
    engineStreams(state.connection, state.engines[engine.id]),
  );
  useEffect(() => {
    if (!following) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [following]);

  const linked = (engineId: string) => engineStreams(state.connection, state.engines[engineId]);
  const fresh = (at: number | undefined) => at !== undefined && now - at < LIVE_TIMEOUT_MS;
  // The feed drops a snapshot identical to the last one before it reaches the listener above, so
  // an idle engine's freshness comes from the feed's own arrival time. The listener's stamp
  // still has to exist: it proves this monitor wrote the engine's list into the cache.
  const engineFresh = (engineId: string) => {
    const written = seen.current.engines.get(engineId);
    if (written === undefined) return false;
    return fresh(Math.max(written, state.lastSnapshotAt(engineId) ?? 0));
  };
  return {
    /** The server follows the engine's `/events`: its streams can be asked for detail. */
    linked,
    /** The engine's list and sessions come from the feed. */
    engineLive: (engineId: string) => linked(engineId) && engineFresh(engineId),
    /** The stream's status and peers come from the feed. */
    streamLive: (engineId: string, key: string) =>
      linked(engineId) && engineFresh(engineId) && fresh(seen.current.streams.get(key)),
  };
}

/**
 * Follows every engine in scope independently: one failing engine marks only its own state, the
 * others keep updating. Engines the dashboard server follows through their own `/events` are
 * read from the merged event feed (stream lists and session counts from snapshots, status and
 * peers from `stream` messages for up to eight streams per engine); everything else, and
 * everything while the feed is reconnecting or silent, is polled.
 */
export function useMonitor(engines: Engine[], selected: string | null): Monitor {
  const client = useQueryClient();
  const live = useFeedData(engines);
  // Consecutive failed list polls per engine. TanStack's `failureCount` restarts with every
  // fetch (it counts retries within one), so the query function keeps this count itself.
  const failures = useRef(new Map<string, number>());
  const engineLive = engines.map((engine) => live.engineLive(engine.id));

  const lists = useQueries({
    queries: engines.map((engine, index) => ({
      queryKey: streamsKey(engine.id),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        try {
          const list = parseStreamList(
            await getEngineJson(engineUrl(engine.id, "streams"), { signal }),
            engine.id,
          );
          failures.current.set(engine.id, 0);
          return list;
        } catch (error) {
          if (!signal.aborted) {
            failures.current.set(engine.id, (failures.current.get(engine.id) ?? 0) + 1);
          }
          throw error;
        }
      },
      enabled: !engineLive[index],
      refetchInterval: (query: { state: { status: string } }) =>
        query.state.status === "error" ? FAILING_INTERVAL_MS : LIST_INTERVAL_MS,
      retry: false,
    })),
  });
  for (const [index, engine] of engines.entries()) {
    if (engineLive[index]) failures.current.set(engine.id, 0);
  }
  const failing = engines.map((_, index) => !engineLive[index] && (lists[index]?.isError ?? false));

  const summaries = useQueries({
    queries: engines.map((engine, index) => ({
      queryKey: summaryKey(engine.id),
      // An engine without `/engine` (older versions) answers 404: totals fall back to lists.
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const body = await getEngineJson(engineUrl(engine.id, "engine"), {
          signal,
          allowNotFound: true,
        });
        if (body === null) return null;
        const summary = parseEngineSummary(body);
        // While live, the snapshot's session counts are newer than this answer's.
        const cached = client.getQueryData<EngineSummary | null>(summaryKey(engine.id));
        return live.engineLive(engine.id) && cached
          ? {
              ...summary,
              activeSessions: cached.activeSessions,
              viewers: cached.viewers,
              occupiedSessions: cached.occupiedSessions,
              maxSessions: cached.maxSessions,
              traffic: cached.traffic ?? summary.traffic,
            }
          : summary;
      },
      // Paused while the engine's list is failing; resumes once it answers again.
      enabled: !failing[index],
      refetchInterval: engineLive[index] ? FEED_SUMMARY_INTERVAL_MS : LIST_INTERVAL_MS,
      retry: false,
    })),
  });

  // TanStack keeps the last good list on error. One failed poll shows it as stale; after
  // DROP_AFTER_FAILURES in a row it is dropped, so a dead engine's rows never freeze.
  const entries = engines.flatMap((engine, index) => {
    const list = lists[index];
    const failed = failures.current.get(engine.id) ?? 0;
    if (!list?.data || (failing[index] && failed >= DROP_AFTER_FAILURES)) return [];
    const stale = failing[index] ?? false;
    return list.data.map((entry) => ({ entry, engine, stale }));
  });
  // The selected stream, or the first one, which the page shows when nothing is chosen.
  const selectedKey = entries.some(({ entry }) => entry.key === selected)
    ? selected
    : (entries[0]?.entry.key ?? null);

  // Detail for the rows of engines the server follows (bounded, see `detailKeys`).
  useEventFeed({
    streams: detailKeys(
      entries.map(({ entry }) => entry),
      selectedKey,
      live.linked,
    ),
  });
  const streamLive = entries.map(({ entry }) => live.streamLive(entry.engineId, entry.key));

  const statuses = useQueries({
    queries: entries.map(({ entry, stale }, index) => ({
      queryKey: statusKey(entry.engineId, entry.network, entry.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchStatus(client, entry, signal),
      enabled: !stale && !streamLive[index],
      refetchInterval: entry.key === selectedKey ? SELECTED_INTERVAL_MS : LIST_INTERVAL_MS,
      retry: false,
    })),
  });

  const rows: StreamRow[] = entries.map(({ entry, engine, stale }, index) => ({
    entry,
    engine,
    status: statuses[index]?.data,
    // A live status is fresh even if the last poll before the feed took over had failed.
    statusError: streamLive[index] ? null : (statuses[index]?.error ?? null),
    stale,
    live: streamLive[index] ?? false,
  }));

  const engineStates: EngineState[] = engines.map((engine, index) => ({
    engine,
    error: failing[index] ? (lists[index]?.error ?? null) : null,
    stale: entries.some((item) => item.engine.id === engine.id && item.stale),
    failures: failing[index] ? (failures.current.get(engine.id) ?? 0) : 0,
    loading: lists[index]?.isPending ?? true,
    summary: summaries[index]?.data ?? null,
    summaryPending: summaries[index]?.isPending ?? true,
    live: engineLive[index] ?? false,
  }));

  const totals = computeTotals(
    engineStates.map((state, index) => ({
      summary: state.error ? null : state.summary,
      streams: state.error ? null : (lists[index]?.data ?? null),
      // A status that failed its last poll, or belongs to a stale engine, is old: leave it out.
      statuses: rows
        .filter((row) => row.engine.id === state.engine.id)
        .map((row) => (row.statusError || row.stale ? null : (row.status ?? null))),
    })),
  );

  return {
    engines: engineStates,
    rows,
    totals,
    loading: engineStates.length > 0 && engineStates.every((state) => state.loading),
    updatedAt: Math.max(
      0,
      ...lists.map((q) => q.dataUpdatedAt),
      ...summaries.map((q) => q.dataUpdatedAt),
      ...statuses.map((q) => q.dataUpdatedAt),
    ),
  };
}

/** Force-stops a stream, then refreshes that engine's list, statuses and summary. */
export function useKillStream() {
  const client = useQueryClient();
  return useMutation<void, EngineApiError, StreamEntry>({
    mutationFn: (entry) => killStream(entry.engineId, entry.network, entry.id),
    onSuccess: (_data, entry) => client.invalidateQueries({ queryKey: ["engine", entry.engineId] }),
  });
}
