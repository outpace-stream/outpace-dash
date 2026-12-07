import { afterEach, describe, expect, it } from "vitest";

import {
  BROADCAST_SORT_KEY,
  DEFAULT_BROADCAST_SORT,
  readBroadcastSort,
  sortBroadcasts,
} from "@/lib/broadcast-sort";
import type { Broadcast } from "@/lib/broadcasts";

function broadcast(overrides: Partial<Broadcast>): Broadcast {
  return {
    name: "x",
    contentId: "",
    infohash: "",
    catalogContentId: null,
    keyName: null,
    state: "idle",
    ingest: null,
    source: null,
    catalog: "off",
    peers: 0,
    ingestingMs: null,
    ingested: null,
    uploaded: null,
    ingestRate: null,
    uploadRate: null,
    ...overrides,
  };
}

const idle = broadcast({ name: "b-idle", peers: 2 });
const rtmp = broadcast({ name: "c-rtmp", state: "ingesting", ingest: "rtmp", peers: 7 });
const pull = broadcast({ name: "A-pull", state: "ingesting", ingest: "pull", peers: null });
const names = (list: Broadcast[]) => list.map((item) => item.name);

afterEach(() => window.localStorage.clear());

describe("broadcast sort", () => {
  it("sorts names case-insensitively in both directions", () => {
    expect(names(sortBroadcasts([rtmp, idle, pull], DEFAULT_BROADCAST_SORT))).toEqual([
      "A-pull",
      "b-idle",
      "c-rtmp",
    ]);
    expect(
      names(sortBroadcasts([rtmp, idle, pull], { column: "name", direction: "desc" })),
    ).toEqual(["c-rtmp", "b-idle", "A-pull"]);
  });

  it("puts ingesting broadcasts first, grouped by producer", () => {
    expect(
      names(sortBroadcasts([idle, rtmp, pull], { column: "status", direction: "asc" })),
    ).toEqual(["A-pull", "c-rtmp", "b-idle"]);
  });

  it("keeps an unreported peer count last in both directions", () => {
    expect(
      names(sortBroadcasts([pull, idle, rtmp], { column: "peers", direction: "desc" })),
    ).toEqual(["c-rtmp", "b-idle", "A-pull"]);
    expect(
      names(sortBroadcasts([pull, idle, rtmp], { column: "peers", direction: "asc" })),
    ).toEqual(["b-idle", "c-rtmp", "A-pull"]);
  });

  it("breaks ties by name", () => {
    const a = broadcast({ name: "a", peers: 1 });
    const b = broadcast({ name: "b", peers: 1 });
    expect(names(sortBroadcasts([b, a], { column: "peers", direction: "desc" }))).toEqual([
      "a",
      "b",
    ]);
  });

  it("reads a saved sort and falls back to name order", () => {
    expect(readBroadcastSort()).toEqual(DEFAULT_BROADCAST_SORT);
    window.localStorage.setItem(
      BROADCAST_SORT_KEY,
      JSON.stringify({ column: "peers", direction: "desc" }),
    );
    expect(readBroadcastSort()).toEqual({ column: "peers", direction: "desc" });
    window.localStorage.setItem(
      BROADCAST_SORT_KEY,
      JSON.stringify({ column: "bogus", direction: "asc" }),
    );
    expect(readBroadcastSort()).toEqual(DEFAULT_BROADCAST_SORT);
    window.localStorage.setItem(BROADCAST_SORT_KEY, "{not json");
    expect(readBroadcastSort()).toEqual(DEFAULT_BROADCAST_SORT);
  });
});
