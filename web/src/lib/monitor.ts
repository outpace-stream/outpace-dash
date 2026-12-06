import { type QueryClient, useMutation, useQueries, useQueryClient } from "@tanstack/react-query";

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
}

export interface EngineState {
  engine: Engine;
  /** The stream list failed: the engine is unreachable or refused. */
  error: Error | null;
  loading: boolean;
  summary: EngineSummary | null;
}

export interface Monitor {
  engines: EngineState[];
  rows: StreamRow[];
  totals: MonitorTotals;
  /** No engine has answered its stream list yet. */
  loading: boolean;
}

/**
 * Polls every engine in scope independently: one failing engine marks only its own state, the
 * others keep updating.
 */
export function useMonitor(engines: Engine[], selected: string | null): Monitor {
  const client = useQueryClient();

  const lists = useQueries({
    queries: engines.map((engine) => ({
      queryKey: streamsKey(engine.id),
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        parseStreamList(
          await getEngineJson(engineUrl(engine.id, "streams"), { signal }),
          engine.id,
        ),
      refetchInterval: LIST_INTERVAL_MS,
      retry: false,
    })),
  });

  const summaries = useQueries({
    queries: engines.map((engine) => ({
      queryKey: summaryKey(engine.id),
      // An engine without `/engine` (older versions) answers 404: totals fall back to lists.
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const body = await getEngineJson(engineUrl(engine.id, "engine"), {
          signal,
          allowNotFound: true,
        });
        return body === null ? null : parseEngineSummary(body);
      },
      refetchInterval: LIST_INTERVAL_MS,
      retry: false,
    })),
  });

  // A failing engine's last good list is dropped (TanStack keeps it on error): its banner
  // says its streams are missing, and its rows would otherwise freeze.
  const entries = engines.flatMap((engine, index) =>
    lists[index]?.error ? [] : (lists[index]?.data ?? []).map((entry) => ({ entry, engine })),
  );
  // The selected stream, or the first one, which the page shows when nothing is chosen.
  const selectedKey = entries.some(({ entry }) => entry.key === selected)
    ? selected
    : (entries[0]?.entry.key ?? null);

  const statuses = useQueries({
    queries: entries.map(({ entry }) => ({
      queryKey: statusKey(entry.engineId, entry.network, entry.id),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchStatus(client, entry, signal),
      refetchInterval: entry.key === selectedKey ? SELECTED_INTERVAL_MS : LIST_INTERVAL_MS,
      retry: false,
    })),
  });

  const rows: StreamRow[] = entries.map(({ entry, engine }, index) => ({
    entry,
    engine,
    status: statuses[index]?.data,
    statusError: statuses[index]?.error ?? null,
  }));

  const engineStates: EngineState[] = engines.map((engine, index) => ({
    engine,
    error: lists[index]?.error ?? null,
    loading: lists[index]?.isPending ?? true,
    summary: summaries[index]?.data ?? null,
  }));

  const totals = computeTotals(
    engineStates.map((state, index) => ({
      summary: state.error ? null : state.summary,
      streams: state.error ? null : (lists[index]?.data ?? null),
      statuses: rows
        .filter((row) => row.engine.id === state.engine.id)
        .map((row) => row.status ?? null),
    })),
  );

  return {
    engines: engineStates,
    rows,
    totals,
    loading: engineStates.length > 0 && engineStates.every((state) => state.loading),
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
