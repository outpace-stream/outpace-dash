import { useCallback, useState } from "react";

import {
  type ActivityRow,
  activityBadge,
  activityIn,
  activityName,
  activityOut,
  activityUpstream,
  activityViewers,
  KIND_LABEL,
} from "@/lib/overview";
import { readPreference, writePreference } from "@/lib/storage";

export const SORT_KEY = "outpace-dash:streams-sort";

export type SortColumn =
  | "name"
  | "kind"
  | "state"
  | "viewers"
  | "peers"
  | "in"
  | "out"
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

/** Each column's sort value; null (unknown, or not applicable to the row's kind) sorts last. */
const VALUES: Record<SortColumn, (row: ActivityRow) => SortValue> = {
  name: (row) => activityName(row).toLocaleLowerCase(),
  kind: (row) => KIND_LABEL[row.kind].toLocaleLowerCase(),
  state: (row) => activityBadge(row).label.toLocaleLowerCase(),
  viewers: activityViewers,
  // Upstream peers: a broadcast has none, so it sorts last like other blank values.
  peers: activityUpstream,
  in: activityIn,
  out: activityOut,
  bitrate: (row) =>
    row.kind === "played"
      ? (row.row.status?.metadata?.bitrate ?? row.row.entry.metadata.bitrate ?? null)
      : null,
  buffer: (row) => (row.kind === "played" ? (row.row.status?.bufferMs ?? null) : null),
  lag: (row) => {
    if (row.kind !== "played") return null;
    const lag = row.row.status?.lag;
    if (!lag || lag.headPieces === null) return null;
    if (lag.headPieces === 0) return 0;
    return lag.headMs;
  },
  outputs: (row) => {
    if (row.kind !== "played") return null;
    const outputs = row.row.status?.outputs;
    // An empty list shows as "none": it sorts with the blanks, not before "cast".
    return outputs && outputs.length > 0 ? outputs.join(", ") : null;
  },
};

/** Text columns start A to Z; number columns start with the largest. */
const TEXT_COLUMNS = new Set<SortColumn>(["name", "kind", "state", "outputs"]);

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
export function sortRows<Row extends ActivityRow>(
  rows: readonly Row[],
  sort: StreamSort | null,
): Row[] {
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
  return typeof value === "string" && Object.hasOwn(VALUES, value);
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
