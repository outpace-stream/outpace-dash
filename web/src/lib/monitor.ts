import { type QueryClient, useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import { type EngineApiError, engineUrl, getEngineJson, killStream } from "@/lib/engine-api";
import type { Engine } from "@/lib/engines";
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
}

export interface EngineState {
  engine: Engine;
  /** The stream list failed: the engine is unreachable or refused. */
  error: Error | null;
  /** Failed once: its last known streams are still listed, marked stale. */
  stale: boolean;
  loading: boolean;
  summary: EngineSummary | null;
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
 * Polls every engine in scope independently: one failing engine marks only its own state, the
 * others keep updating.
 */
export function useMonitor(engines: Engine[], selected: string | null): Monitor {
  const client = useQueryClient();
  // Consecutive failed list polls per engine. TanStack's `failureCount` restarts with every
  // fetch (it counts retries within one), so the query function keeps this count itself.
  const failures = useRef(new Map<string, number>());

  const lists = useQueries({
    queries: engines.map((engine) => ({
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
      refetchInterval: (query: { state: { status: string } }) =>
        query.state.status === "error" ? FAILING_INTERVAL_MS : LIST_INTERVAL_MS,
      retry: false,
    })),
  });
  const failing = engines.map((_, index) => lists[index]?.isError ?? false);

  const summaries = useQueries({
    queries: engines.map((engine, index) => ({
      queryKey: summaryKey(engine.id),
      // An engine without `/engine` (older versions) answers 404: totals fall back to lists.
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const body = await getEngineJson(engineUrl(engine.id, "engine"), {
          signal,
          allowNotFound: true,
        });
        return body === null ? null : parseEngineSummary(body);
      },
      // Paused while the engine's list is failing; resumes once it answers again.
      enabled: !failing[index],
      refetchInterval: LIST_INTERVAL_MS,
      retry: false,
    })),
  });

  // TanStack keeps the last good list on error. One failed poll shows it as stale; after
  // DROP_AFTER_FAILURES in a row it is dropped, so a dead engine's rows never freeze.
  const entries = engines.flatMap((engine, index) => {
    const list = lists[index];
    const failed = failures.current.get(engine.id) ?? 0;
    if (!list?.data || (list.isError && failed >= DROP_AFTER_FAILURES)) return [];
    const stale = list.isError;
    return list.data.map((entry) => ({ entry, engine, stale }));
  });
  // The selected stream, or the first one, which the page shows when nothing is chosen.
  const selectedKey = entries.some(({ entry }) => entry.key === selected)
    ? selected
    : (entries[0]?.entry.key ?? null);

  const statuses = useQueries({
    queries: entries.map(({ entry, stale }) => ({
      queryKey: statusKey(entry.engineId, entry.network, entry.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchStatus(client, entry, signal),
      enabled: !stale,
      refetchInterval: entry.key === selectedKey ? SELECTED_INTERVAL_MS : LIST_INTERVAL_MS,
      retry: false,
    })),
  });

  const rows: StreamRow[] = entries.map(({ entry, engine, stale }, index) => ({
    entry,
    engine,
    status: statuses[index]?.data,
    statusError: statuses[index]?.error ?? null,
    stale,
  }));

  const engineStates: EngineState[] = engines.map((engine, index) => ({
    engine,
    error: lists[index]?.error ?? null,
    stale: entries.some((item) => item.engine.id === engine.id && item.stale),
    loading: lists[index]?.isPending ?? true,
    summary: summaries[index]?.data ?? null,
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
