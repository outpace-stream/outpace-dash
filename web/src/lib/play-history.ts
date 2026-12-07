/**
 * The dashboard server's play history (`GET /api/history`): every stream each configured engine
 * played, recorded from the engines' event feeds, most recently played first. Entries are removed
 * one at a time or cleared per engine with `DELETE /api/history`.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export interface HistoryEntry {
  engine: string;
  network: string;
  id: string;
  name: string | null;
  /** Unix milliseconds. */
  lastPlayed: number;
  plays: number;
}

/** Why there is no history: off on the server, or the request failed. */
export class HistoryError extends Error {
  readonly unavailable: boolean;
  constructor(message: string, unavailable: boolean) {
    super(message);
    this.unavailable = unavailable;
  }
}

export const HISTORY_REFRESH_MS = 10_000;

export function parseHistory(body: unknown): HistoryEntry[] {
  if (typeof body !== "object" || body === null) return [];
  const entries = (body as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) return [];
  const result: HistoryEntry[] = [];
  for (const item of entries) {
    if (typeof item !== "object" || item === null) continue;
    const { engine, network, id, name, last_played, plays } = item as Record<string, unknown>;
    if (typeof engine !== "string" || typeof network !== "string" || typeof id !== "string") {
      continue;
    }
    if (typeof last_played !== "number") continue;
    result.push({
      engine,
      network,
      id,
      name: typeof name === "string" && name ? name : null,
      lastPlayed: last_played,
      plays: typeof plays === "number" ? plays : 1,
    });
  }
  return result;
}

/** The server's error message, or the status when the body has none. */
async function failure(response: Response): Promise<HistoryError> {
  let message = `HTTP ${response.status}`;
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message) message = body.message;
  } catch {
    // Not JSON: keep the status.
  }
  return new HistoryError(message, response.status === 503);
}

export async function fetchHistory(
  signal?: AbortSignal,
  url = "/api/history",
): Promise<HistoryEntry[]> {
  const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!response.ok) throw await failure(response);
  return parseHistory(await response.json());
}

export const HISTORY_KEY = ["play-history"] as const;
/** Rows the server keeps at most, so a list of one engine with this limit is all of it. */
export const HISTORY_MAX_ROWS = 1000;

/** What to remove: one stream of an engine, or (without `target`) all of its entries. */
export interface HistoryRemoval {
  engine: string;
  target?: { network: string; id: string };
}

export function historyDeleteUrl({ engine, target }: HistoryRemoval): string {
  const params = new URLSearchParams({ engine });
  if (target) {
    params.set("network", target.network);
    params.set("id", target.id);
  }
  return `/api/history?${params}`;
}

/** `entries` without the ones `removal` names. */
export function withoutRemoved(
  entries: readonly HistoryEntry[],
  { engine, target }: HistoryRemoval,
): HistoryEntry[] {
  return entries.filter(
    (entry) =>
      entry.engine !== engine ||
      (target !== undefined && (entry.network !== target.network || entry.id !== target.id)),
  );
}

/** Removes entries on the server. An entry that is already gone (404) counts as removed. */
export async function deleteHistory(removal: HistoryRemoval): Promise<void> {
  const response = await fetch(historyDeleteUrl(removal), {
    method: "DELETE",
    headers: { Accept: "application/json" },
  });
  if (response.ok || (response.status === 404 && removal.target)) return;
  throw await failure(response);
}

/**
 * Removes history entries optimistically: the list drops them at once, comes back if the server
 * refuses, and refetches either way.
 */
export function useRemoveHistory() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: deleteHistory,
    onMutate: async (removal) => {
      // A refetch in flight would overwrite the optimistic list.
      await client.cancelQueries({ queryKey: HISTORY_KEY });
      const previous = client.getQueryData<HistoryEntry[]>(HISTORY_KEY);
      if (previous) client.setQueryData(HISTORY_KEY, withoutRemoved(previous, removal));
      return { previous };
    },
    onError: (_error, _removal, context) => {
      if (context?.previous) client.setQueryData(HISTORY_KEY, context.previous);
    },
    onSettled: () => client.invalidateQueries({ queryKey: HISTORY_KEY }),
  });
}

/** The history, refreshed while the list is on screen. */
export function useHistory() {
  return useQuery({
    queryKey: HISTORY_KEY,
    queryFn: ({ signal }) => fetchHistory(signal),
    refetchInterval: HISTORY_REFRESH_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
}

/**
 * How many entries `engine` has. The list above is capped at the server's default limit across
 * every engine, so a confirmation that names the count asks for that engine's full list.
 */
export function useHistoryCount(engine: string | null, enabled: boolean) {
  return useQuery({
    queryKey: [...HISTORY_KEY, "engine", engine],
    queryFn: async ({ signal }) =>
      (
        await fetchHistory(
          signal,
          `/api/history?${new URLSearchParams({ engine: engine ?? "", limit: String(HISTORY_MAX_ROWS) })}`,
        )
      ).length,
    enabled: enabled && engine !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}
