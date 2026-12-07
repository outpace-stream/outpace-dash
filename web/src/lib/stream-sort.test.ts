import { beforeEach, describe, expect, it } from "vitest";

import type { StreamRow } from "@/lib/monitor";
import { firstDirection, readSort, SORT_KEY, sortRows } from "@/lib/stream-sort";
import { parseStatus, parseStreamList } from "@/lib/streams";

function row(id: string, status: Record<string, unknown> | null, clients = 0): StreamRow {
  const [entry] = parseStreamList({ streams: [{ network: "ace", id, clients }] }, "home");
  return {
    entry,
    engine: { id: "home", name: "Home" },
    status: status === null ? undefined : parseStatus({ phase: "playing", ...status }, 0),
    statusError: null,
    stale: false,
    live: false,
  } as unknown as StreamRow;
}

const ids = (rows: StreamRow[]) => rows.map((item) => item.entry.id);

describe("sortRows", () => {
  const rows = [
    row("b", { peers: 6, metadata: { title: "Bravo" } }, 1),
    row("unknown", null, 0),
    row("a", { peers: 28, metadata: { title: "alpha" } }, 3),
    row("c", { peers: 6, metadata: { title: "Charlie" } }, 2),
  ];

  it("keeps the engine's order without a sort", () => {
    expect(ids(sortRows(rows, null))).toEqual(["b", "unknown", "a", "c"]);
  });

  it("sorts numbers both ways, keeping ties in engine order and unknowns last", () => {
    expect(ids(sortRows(rows, { column: "peers", direction: "desc" }))).toEqual([
      "a",
      "b",
      "c",
      "unknown",
    ]);
    expect(ids(sortRows(rows, { column: "peers", direction: "asc" }))).toEqual([
      "b",
      "c",
      "a",
      "unknown",
    ]);
  });

  it("sorts names case-insensitively", () => {
    // The row without a status falls back to its id as a name.
    expect(ids(sortRows(rows, { column: "name", direction: "asc" }))).toEqual([
      "a",
      "b",
      "c",
      "unknown",
    ]);
  });

  it("sorts viewers, which every row has", () => {
    expect(ids(sortRows(rows, { column: "viewers", direction: "desc" }))).toEqual([
      "a",
      "c",
      "b",
      "unknown",
    ]);
  });

  it("starts text columns A to Z and number columns largest first", () => {
    expect(firstDirection("name")).toBe("asc");
    expect(firstDirection("down")).toBe("desc");
  });
});

describe("readSort", () => {
  beforeEach(() => localStorage.clear());

  it("reads a saved sort and ignores invalid ones", () => {
    expect(readSort()).toBeNull();
    localStorage.setItem(SORT_KEY, JSON.stringify({ column: "up", direction: "asc" }));
    expect(readSort()).toEqual({ column: "up", direction: "asc" });
    for (const bad of ["{", '{"column":"nope","direction":"asc"}', '{"column":"up"}']) {
      localStorage.setItem(SORT_KEY, bad);
      expect(readSort()).toBeNull();
    }
  });
});
