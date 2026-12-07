import { describe, expect, it } from "vitest";

import { parseBroadcasts } from "@/lib/broadcasts";
import type { Engine } from "@/lib/engines";
import type { StreamRow } from "@/lib/monitor";
import {
  activityRows,
  broadcastBadge,
  broadcastKey,
  isActiveBroadcast,
  overviewTotals,
} from "@/lib/overview";
import { type MonitorTotals, parseEngineSummary } from "@/lib/streams";

const engine = { id: "home", name: "Home" } as unknown as Engine;

const monitor: MonitorTotals = {
  download: 1_000,
  upload: 200,
  peers: 10,
  peersServed: 4,
  sessions: 2,
  maxSessions: 8,
  viewers: 3,
  memory: 5_000,
};

const broadcasts = parseBroadcasts({
  broadcasts: [
    { name: "live", state: "ingesting", peers: 2, ingest_rate: 500, upload_rate: 300 },
    { name: "idle", state: "idle", peers: 0 },
    { name: "fetched", state: "idle", peers: 1, upload_rate: 50 },
  ],
});

const kind = (down: number | null, up: number | null) => ({
  downloaded: 0,
  uploaded: 0,
  download_rate: down,
  upload_rate: up,
});

describe("overviewTotals", () => {
  it("takes rates and their split from the engine's traffic totals", () => {
    const summary = parseEngineSummary({
      traffic: {
        played: kind(900, 150),
        seeding: kind(100, 40),
        broadcast: kind(500, 350),
        total: kind(1_500, 540),
      },
    });
    expect(overviewTotals(monitor, [summary], broadcasts)).toEqual({
      source: "traffic",
      download: 1_500,
      swarm: 1_000,
      ingest: 500,
      upload: 540,
      relay: 150,
      broadcastOut: 350,
      seeding: 40,
      upstreamPeers: 10,
      servedPeers: 7,
      sessions: 2,
      maxSessions: 8,
      viewers: 3,
      memory: 5_000,
    });
  });

  it("keeps a rate the engine has not measured yet unknown", () => {
    const summary = parseEngineSummary({
      traffic: {
        played: kind(null, null),
        seeding: kind(null, null),
        broadcast: kind(null, null),
        total: kind(null, null),
      },
    });
    const totals = overviewTotals(monitor, [summary], []);
    expect(totals.source).toBe("traffic");
    expect(totals.download).toBeNull();
    expect(totals.swarm).toBeNull();
  });

  it("falls back to the sum of streams and broadcasts without traffic totals", () => {
    const totals = overviewTotals(monitor, [parseEngineSummary({})], broadcasts);
    expect(totals).toMatchObject({
      source: "rows",
      download: 1_500,
      swarm: 1_000,
      ingest: 500,
      upload: 550,
      relay: 200,
      broadcastOut: 350,
      seeding: null,
    });
    // An engine that has not answered `/engine` yet also falls back.
    expect(overviewTotals(monitor, [null], []).source).toBe("rows");
  });
});

describe("activityRows", () => {
  it("lists played streams, then broadcasts that ingest or serve peers", () => {
    const stream = { entry: { key: "home/ace/x" }, engine } as unknown as StreamRow;
    const rows = activityRows([stream], [{ engine, broadcasts }]);
    expect(rows.map((row) => row.key)).toEqual([
      "home/ace/x",
      broadcastKey("home", "live"),
      broadcastKey("home", "fetched"),
    ]);
    expect(broadcasts.map(isActiveBroadcast)).toEqual([true, false, true]);
  });

  it("shows a pull source that is not streaming in the broadcast's state", () => {
    const [retrying] = parseBroadcasts({
      broadcasts: [{ name: "b", state: "ingesting", source: { state: "backoff", attempts: 3 } }],
    });
    if (!retrying) throw new Error("no broadcast");
    expect(broadcastBadge(retrying)).toEqual({ label: "Retrying", tone: "warn" });
  });
});
