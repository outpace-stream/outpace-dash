import { useCallback, useState } from "react";

import type { Broadcast } from "@/lib/broadcasts";
import { readPreference, writePreference } from "@/lib/storage";

export const BROADCAST_SORT_KEY = "outpace-dash:broadcasts-sort";

export type BroadcastSortColumn = "name" | "status" | "peers";
export type SortDirection = "asc" | "desc";

export interface BroadcastSort {
  column: BroadcastSortColumn;
  direction: SortDirection;
}

/** The engine lists broadcasts by name, so that is the starting order. */
export const DEFAULT_BROADCAST_SORT: BroadcastSort = { column: "name", direction: "asc" };

/** The columns, for the phone picker. */
export const BROADCAST_SORT_OPTIONS = [
  { key: "name", label: "Name", kind: "text" },
  { key: "status", label: "Status (ingesting first)", kind: "text" },
  { key: "peers", label: "Peers", kind: "number" },
] as const satisfies readonly {
  key: BroadcastSortColumn;
  label: string;
  kind: "text" | "number";
}[];

type SortValue = string | number | null;

/**
 * Each column's sort value; null (unknown) always sorts last. Status ranks an ingesting
 * broadcast above an idle one, then groups by producer.
 */
const VALUES: Record<BroadcastSortColumn, (broadcast: Broadcast) => SortValue> = {
  name: (b) => b.name.toLocaleLowerCase(),
  status: (b) => `${b.state === "ingesting" ? 0 : 1} ${b.ingest ?? "~"}`,
  peers: (b) => b.peers,
};

/** Text columns start A to Z; counts start with the largest. */
export function firstDirection(column: BroadcastSortColumn): SortDirection {
  return column === "peers" ? "desc" : "asc";
}

function compare(a: SortValue, b: SortValue): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/** Broadcasts in `sort` order; ties fall back to the name, and unknown values go last. */
export function sortBroadcasts(broadcasts: readonly Broadcast[], sort: BroadcastSort): Broadcast[] {
  const value = VALUES[sort.column];
  const sign = sort.direction === "asc" ? 1 : -1;
  const byName = (a: Broadcast, b: Broadcast) => a.name.localeCompare(b.name);
  return [...broadcasts].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null || vb === null) {
      if (va === vb) return byName(a, b);
      return va === null ? 1 : -1;
    }
    return sign * compare(va, vb) || byName(a, b);
  });
}

function isColumn(value: unknown): value is BroadcastSortColumn {
  return typeof value === "string" && value in VALUES;
}

/** The saved sort, or the default when there is none or it is unreadable. */
export function readBroadcastSort(): BroadcastSort {
  try {
    const saved = JSON.parse(
      readPreference(BROADCAST_SORT_KEY) ?? "null",
    ) as Partial<BroadcastSort> | null;
    if (!saved || !isColumn(saved.column)) return DEFAULT_BROADCAST_SORT;
    if (saved.direction !== "asc" && saved.direction !== "desc") return DEFAULT_BROADCAST_SORT;
    return { column: saved.column, direction: saved.direction };
  } catch {
    return DEFAULT_BROADCAST_SORT;
  }
}

/**
 * The viewer's broadcast sort, remembered in this browser. `toggle` sorts by a column (a header
 * click), reversing it when it is already the sorted one; `set` picks a column and direction (the
 * phone picker).
 */
export function useBroadcastSort() {
  const [sort, setSort] = useState<BroadcastSort>(readBroadcastSort);
  const save = useCallback((next: BroadcastSort) => {
    writePreference(BROADCAST_SORT_KEY, JSON.stringify(next));
    setSort(next);
  }, []);
  const toggle = useCallback(
    (column: BroadcastSortColumn) =>
      save(
        sort.column === column
          ? { column, direction: sort.direction === "asc" ? "desc" : "asc" }
          : { column, direction: firstDirection(column) },
      ),
    [save, sort],
  );
  return { sort, toggle, set: save };
}
