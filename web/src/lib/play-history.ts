/**
 * The dashboard server's play history (`GET /api/history`): every stream each configured engine
 * played, recorded from the engines' event feeds, most recently played first. Entries are removed
 * one at a time or cleared per engine with `DELETE /api/history`.
 */
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";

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
/** The list a search runs on: every entry, not only the recent ones. */
export const FULL_HISTORY_KEY = [...HISTORY_KEY, "all"] as const;
/** Rows the server keeps at most, so a list with this limit is all of it. */
export const HISTORY_MAX_ROWS = 1000;

/** What to remove: one stream of an engine, or (without `target`) all of its entries. */
export interface HistoryRemoval {
  engine: string;
  target?: { network: string; id: string };
}

/**
 * The `DELETE` URL for `removal`. Parts are encoded with `encodeURIComponent`, not
 * URLSearchParams: the server keeps `+` literal, so a space must travel as `%20`.
 */
export function historyDeleteUrl({ engine, target }: HistoryRemoval): string {
  const parts = [`engine=${encodeURIComponent(engine)}`];
  if (target) {
    parts.push(`network=${encodeURIComponent(target.network)}`);
    parts.push(`id=${encodeURIComponent(target.id)}`);
  }
  return `/api/history?${parts.join("&")}`;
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

const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** Shorter words are not looked up in ids: a "2" or "ab" is in nearly every one. */
const MIN_ID_WORD = 4;

/**
 * The entries with every word of `query` in their name, network, engine or id, whatever the case
 * and accents. `engineName` gives the name the list shows for an engine id.
 */
export function searchHistory(
  entries: readonly HistoryEntry[],
  query: string,
  engineName: (id: string) => string,
): HistoryEntry[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries.slice();
  return entries.filter((entry) => {
    const text = plain(`${entry.name ?? ""} ${entry.network} ${engineName(entry.engine)}`);
    const id = plain(`${entry.network}/${entry.id}`);
    return words.every(
      (word) => text.includes(word) || (word.length >= MIN_ID_WORD && id.includes(word)),
    );
  });
}

/**
 * What a removal did: `removed`, or `missing` when the server had no such entry (a single-row
 * delete answered 404), so the list on screen was out of date.
 */
export type RemovalOutcome = "removed" | "missing";

/** Removes entries on the server. */
export async function deleteHistory(removal: HistoryRemoval): Promise<RemovalOutcome> {
  const response = await fetch(historyDeleteUrl(removal), {
    method: "DELETE",
    headers: { Accept: "application/json" },
  });
  if (response.ok) return "removed";
  if (response.status === 404 && removal.target) return "missing";
  throw await failure(response);
}

export const REMOVE_HISTORY_KEY = [...HISTORY_KEY, "remove"] as const;

/**
 * Removes history entries. The cached list keeps a row until the server confirms; meanwhile
 * {@link usePendingRemovals} hides every pending removal, so a refetch or another removal cannot
 * bring the row back, and a refused removal reappears by itself. The list refetches once the
 * last removal settles, or at once when the server had no such entry.
 */
export function useRemoveHistory() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: REMOVE_HISTORY_KEY,
    mutationFn: deleteHistory,
    onSuccess: async (_outcome, removal) => {
      // A refetch in flight may have read the row before the server removed it.
      await Promise.all(
        [HISTORY_KEY, FULL_HISTORY_KEY].map(async (queryKey) => {
          await client.cancelQueries({ queryKey, exact: true });
          client.setQueryData<HistoryEntry[]>(
            queryKey,
            (current) => current && withoutRemoved(current, removal),
          );
        }),
      );
    },
    onSettled: (outcome) => {
      // This mutation still counts as one in flight.
      const last = client.isMutating({ mutationKey: REMOVE_HISTORY_KEY }) === 1;
      if (last || outcome === "missing") {
        // Not awaited: the mutation leaves the pending state at once.
        void client.invalidateQueries({ queryKey: HISTORY_KEY });
      }
    },
  });
}

/** The removals still waiting for the server. */
export function usePendingRemovals(): HistoryRemoval[] {
  return useMutationState({
    filters: { mutationKey: REMOVE_HISTORY_KEY, status: "pending" },
    select: (mutation) => mutation.state.variables as HistoryRemoval,
  });
}

/** `entries` without every pending removal. */
export function withoutPending(
  entries: readonly HistoryEntry[],
  pending: readonly HistoryRemoval[],
): HistoryEntry[] {
  return pending.reduce<HistoryEntry[]>(
    (rest, removal) => withoutRemoved(rest, removal),
    entries.slice(),
  );
}

/**
 * The history, refreshed while the list is on screen: the server's recent entries, or with `all`
 * every one it keeps. The recent ones stand in until the full list arrives.
 */
export function useHistory(all = false) {
  const client = useQueryClient();
  return useQuery({
    queryKey: all ? FULL_HISTORY_KEY : HISTORY_KEY,
    queryFn: ({ signal }) =>
      fetchHistory(signal, all ? `/api/history?limit=${HISTORY_MAX_ROWS}` : undefined),
    placeholderData: all ? client.getQueryData<HistoryEntry[]>(HISTORY_KEY) : undefined,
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
