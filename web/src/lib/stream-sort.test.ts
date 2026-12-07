import { beforeEach, describe, expect, it } from "vitest";

import { parseBroadcasts } from "@/lib/broadcasts";
import type { StreamRow } from "@/lib/monitor";
import { type ActivityRow, broadcastKey } from "@/lib/overview";
import { firstDirection, readSort, SORT_KEY, sortRows } from "@/lib/stream-sort";
import { parseStatus, parseStreamList } from "@/lib/streams";

const engine = { id: "home", name: "Home" } as unknown as StreamRow["engine"];

function row(id: string, status: Record<string, unknown> | null, clients = 0): ActivityRow {
  const [entry] = parseStreamList({ streams: [{ network: "ace", id, clients }] }, "home");
  const stream = {
    entry,
    engine,
    status: status === null ? undefined : parseStatus({ phase: "playing", ...status }, 0),
    statusError: null,
    stale: false,
    live: false,
  } as unknown as StreamRow;
  return { kind: "played", key: stream.entry.key, engine, row: stream };
}

function broadcast(name: string, fields: Record<string, unknown>): ActivityRow {
  const [item] = parseBroadcasts({ broadcasts: [{ name, state: "ingesting", ...fields }] });
  if (!item) throw new Error("bad broadcast");
  return {
    kind: "broadcast",
    key: broadcastKey("home", name),
    engine,
    broadcast: item,
    stale: false,
  };
}

const ids = (rows: ActivityRow[]) =>
  rows.map((item) => (item.kind === "played" ? item.row.entry.id : item.broadcast.name));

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

  it("sorts an empty outputs list with the blanks", () => {
    const outputs = [
      row("none", { outputs: [] }),
      row("hls", { outputs: ["hls"] }),
      row("blank", { metadata: {} }),
      row("cast", { outputs: ["cast"] }),
    ];
    expect(ids(sortRows(outputs, { column: "outputs", direction: "asc" }))).toEqual([
      "cast",
      "hls",
      "none",
      "blank",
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
    expect(firstDirection("in")).toBe("desc");
    expect(firstDirection("kind")).toBe("asc");
  });
});

describe("sortRows with broadcasts", () => {
  const rows = [
    row("p", { peers: 6, bitrate: 8_000_000, buffer_ms: 4_000 }, 1),
    broadcast("live", { ingest_rate: 2_000_000, upload_rate: 300, peers: 2 }),
    row("q", { peers: 3, bitrate: 800_000, buffer_ms: 9_000 }, 0),
  ];

  it("sorts In across kinds: swarm download and producer ingest", () => {
    expect(ids(sortRows(rows, { column: "in", direction: "desc" }))).toEqual(["live", "p", "q"]);
  });

  it("puts broadcasts last on columns they leave blank, in both directions", () => {
    expect(ids(sortRows(rows, { column: "buffer", direction: "desc" }))).toEqual([
      "q",
      "p",
      "live",
    ]);
    expect(ids(sortRows(rows, { column: "viewers", direction: "asc" }))).toEqual([
      "q",
      "p",
      "live",
    ]);
  });

  it("sorts by kind, Broadcast before Played from A to Z", () => {
    expect(ids(sortRows(rows, { column: "kind", direction: "asc" }))).toEqual(["live", "p", "q"]);
  });
});

describe("readSort", () => {
  beforeEach(() => localStorage.clear());

  it("reads a saved sort and ignores invalid ones", () => {
    expect(readSort()).toBeNull();
    localStorage.setItem(SORT_KEY, JSON.stringify({ column: "out", direction: "asc" }));
    expect(readSort()).toEqual({ column: "out", direction: "asc" });
    for (const bad of [
      "{",
      '{"column":"up","direction":"asc"}',
      '{"column":"out"}',
      '{"column":"constructor","direction":"asc"}',
    ]) {
      localStorage.setItem(SORT_KEY, bad);
      expect(readSort()).toBeNull();
    }
  });
});
