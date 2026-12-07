import { useCallback, useState } from "react";

import { rowBadge } from "@/components/streams/parts";
import type { StreamRow } from "@/lib/monitor";
import { readPreference, writePreference } from "@/lib/storage";
import { downloadRate, streamName } from "@/lib/streams";

export const SORT_KEY = "outpace-dash:streams-sort";

export type SortColumn =
  | "name"
  | "state"
  | "viewers"
  | "peers"
  | "down"
  | "up"
  | "bitrate"
  | "buffer"
  | "lag"
  | "outputs";

export type SortDirection = "asc" | "desc";

export interface StreamSort {
  column: SortColumn;
  direction: SortDirection;
}

type SortValue = string | number | null;

/** Each column's sort value; null (unknown) always sorts last. */
const VALUES: Record<SortColumn, (row: StreamRow) => SortValue> = {
  name: (row) => streamName(row.entry, row.status).toLocaleLowerCase(),
  state: (row) => rowBadge(row).label.toLocaleLowerCase(),
  viewers: (row) => row.entry.clients,
  peers: (row) => row.status?.peers ?? null,
  down: (row) => downloadRate(row.status),
  up: (row) => row.status?.uploadRate ?? null,
  bitrate: (row) => row.status?.metadata?.bitrate ?? row.entry.metadata.bitrate ?? null,
  buffer: (row) => row.status?.bufferMs ?? null,
  lag: (row) => {
    const lag = row.status?.lag;
    if (!lag || lag.headPieces === null) return null;
    if (lag.headPieces === 0) return 0;
    return lag.headMs;
  },
  outputs: (row) => {
    const outputs = row.status?.outputs;
    return outputs ? outputs.join(", ") : null;
  },
};

/** Text columns start A to Z; number columns start with the largest. */
const TEXT_COLUMNS = new Set<SortColumn>(["name", "state", "outputs"]);

export function firstDirection(column: SortColumn): SortDirection {
  return TEXT_COLUMNS.has(column) ? "asc" : "desc";
}

function compare(a: SortValue, b: SortValue): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/**
 * The rows in `sort` order; with no sort, the engine's order. Stable, so equal values keep the
 * engine's order, and unknown values go last in both directions.
 */
export function sortRows(rows: readonly StreamRow[], sort: StreamSort | null): StreamRow[] {
  if (!sort) return [...rows];
  const value = VALUES[sort.column];
  const sign = sort.direction === "asc" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: value(row) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        if (a.value === b.value) return a.index - b.index;
        return a.value === null ? 1 : -1;
      }
      return sign * compare(a.value, b.value) || a.index - b.index;
    })
    .map((item) => item.row);
}

function isColumn(value: unknown): value is SortColumn {
  return typeof value === "string" && value in VALUES;
}

/** The saved sort, or null when there is none or it is unreadable. */
export function readSort(): StreamSort | null {
  try {
    const saved = JSON.parse(readPreference(SORT_KEY) ?? "null") as Partial<StreamSort> | null;
    if (!saved || !isColumn(saved.column)) return null;
    if (saved.direction !== "asc" && saved.direction !== "desc") return null;
    return { column: saved.column, direction: saved.direction };
  } catch {
    return null;
  }
}

/**
 * The viewer's sort, remembered in this browser. `toggle` sorts by a column, or reverses the
 * order when it is already the sorted one.
 */
export function useStreamSort() {
  const [sort, setSort] = useState<StreamSort | null>(readSort);
  const toggle = useCallback((column: SortColumn) => {
    setSort((current) => {
      const next: StreamSort =
        current?.column === column
          ? { column, direction: current.direction === "asc" ? "desc" : "asc" }
          : { column, direction: firstDirection(column) };
      writePreference(SORT_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  return { sort, toggle };
}
