/**
 * The dashboard server's play history (`GET /api/history`): every stream each configured engine
 * played, recorded from the engines' event feeds, most recently played first.
 */
import { useQuery } from "@tanstack/react-query";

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

export async function fetchHistory(signal?: AbortSignal): Promise<HistoryEntry[]> {
  const response = await fetch("/api/history", { signal, headers: { Accept: "application/json" } });
  if (!response.ok) {
    let message = `HTTP ${response.status}`;
    try {
      const body = (await response.json()) as { message?: unknown };
      if (typeof body.message === "string" && body.message) message = body.message;
    } catch {
      // Not JSON: keep the status.
    }
    throw new HistoryError(message, response.status === 503);
  }
  return parseHistory(await response.json());
}

/** The history, refreshed while `enabled` (the list is on screen). */
export function useHistory(enabled = true) {
  return useQuery({
    queryKey: ["play-history"],
    queryFn: ({ signal }) => fetchHistory(signal),
    enabled,
    refetchInterval: HISTORY_REFRESH_MS,
    refetchIntervalInBackground: false,
    retry: false,
  });
}
