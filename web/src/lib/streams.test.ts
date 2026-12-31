import { describe, expect, it } from "vitest";

import {
  computeTotals,
  type EngineSummary,
  parseEngineSummary,
  parseStatus,
  parseStreamList,
  type StreamStatus,
  shortId,
  stateBadge,
  streamName,
  withUploadRate,
} from "@/lib/streams";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";

function status(fields: Record<string, unknown>, at = 0): StreamStatus {
  return parseStatus({ phase: "playing", ...fields }, at);
}

function summary(fields: Partial<EngineSummary>): EngineSummary {
  return {
    version: null,
    uptimeSeconds: null,
    activeSessions: null,
    viewers: null,
    occupiedSessions: null,
    maxSessions: null,
    memoryResident: null,
    cast: null,
    broadcasts: null,
    traffic: null,
    ...fields,
  };
}

describe("parseStreamList", () => {
  it("maps entries and drops malformed or repeated ones", () => {
    const entries = parseStreamList(
      {
        streams: [
          {
            network: "ace",
            id: ID,
            clients: 2,
            client_list: [{ address: "192.168.1.20", since: 100 }, { since: 200 }, "junk"],
            metadata: { title: "Synthetic", bitrate: 800, categories: ["a", 1] },
          },
          { network: "ace", id: ID, clients: 9 },
          { network: "ace" },
          null,
        ],
      },
      "home",
    );
    expect(entries).toEqual([
      {
        engineId: "home",
        network: "ace",
        id: ID,
        key: `home/ace/${ID}`,
        clients: 2,
        viewers: [
          { address: "192.168.1.20", since: 100 },
          { address: null, since: 200 },
        ],
        metadata: { title: "Synthetic", bitrate: 800, categories: ["a"] },
      },
    ]);
  });

  it("rejects a body without a stream array", () => {
    expect(() => parseStreamList({}, "home")).toThrow();
  });
});

describe("parseStatus", () => {
  it("reads a running session", () => {
    const parsed = parseStatus(
      {
        phase: "playing",
        error: null,
        stalled: true,
        peers: 4,
        peers_served: 2,
        bitrate: 2_400_000,
        buffer_ms: 6200,
        uploaded: 1000,
        lag: {
          head: 10,
          request_head: 12,
          cursor: 7,
          head_pieces: 3,
          request_pieces: 5,
          head_ms: 4500,
        },
        recovery: { upstream_reconnects: 1, signature_rejects: 2 },
        normalization: { generation: 2, state: "failed", failure: "child_exit" },
        resolution: { source: "catalog", namespace: "acestream", saved_age_s: null },
        max_sessions: null,
        occupied_sessions: 1,
      },
      42,
    );
    expect(parsed.phase).toBe("playing");
    expect(parsed.stalled).toBe(true);
    expect(parsed.bitrate).toBe(2_400_000);
    expect(parsed.lag?.headMs).toBe(4500);
    expect(parsed.recovery?.upstreamReconnects).toBe(1);
    expect(parsed.recovery?.staleTeardowns).toBeNull();
    // An engine before v1.8.0 does not send this one: unknown, not zero.
    expect(parsed.recovery?.skippedBehindLive).toBeNull();
    expect(parsed.normalization).toEqual({ state: "failed", failure: "child_exit" });
    expect(parsed.resolution?.source).toBe("catalog");
    expect(parsed.maxSessions).toBeNull();
    expect(parsed.fetchedAt).toBe(42);
    expect(parsed.uploadRate).toBeNull();
  });

  it("keeps the two kinds of skip apart", () => {
    const { recovery } = parseStatus(
      { phase: "playing", recovery: { skipped_evicted_gaps: 1, skipped_behind_live: 4 } },
      42,
    );
    expect(recovery).toMatchObject({ skippedEvictedGaps: 1, skippedBehindLive: 4 });
  });

  it("leaves fields missing from a start-attempt record null, not zero", () => {
    const parsed = parseStatus(
      {
        phase: "failed",
        error: { code: "no_peers", message: "no peer is sharing this stream" },
        clients: 0,
        client_list: [],
        peers: 0,
      },
      0,
    );
    expect(parsed.error).toEqual({ code: "no_peers", message: "no peer is sharing this stream" });
    expect(parsed.bitrate).toBeNull();
    expect(parsed.bufferMs).toBeNull();
    expect(parsed.uploaded).toBeNull();
    expect(parsed.lag).toBeNull();
    expect(parsed.peersServed).toBeNull();
  });

  it("keeps an unknown phase as text", () => {
    const parsed = parseStatus({ phase: "warming" }, 0);
    expect(parsed.phase).toBeNull();
    expect(stateBadge(parsed).label).toBe("warming");
  });
});

describe("withUploadRate", () => {
  it("derives the rate from the uploaded counter", () => {
    const first = status({ uploaded: 1_000 }, 1_000);
    expect(withUploadRate(undefined, first).uploadRate).toBeNull();
    const second = withUploadRate(first, status({ uploaded: 7_000 }, 3_000));
    expect(second.uploadRate).toBe(3_000);
  });

  it("drops the rate when the counter went backwards (a new session)", () => {
    const first = status({ uploaded: 9_000 }, 0);
    expect(withUploadRate(first, status({ uploaded: 10 }, 2_000)).uploadRate).toBeNull();
  });
});

describe("computeTotals", () => {
  it("sums rates and peers across streams and engines", () => {
    const a = withUploadRate(
      status({ uploaded: 0 }, 0),
      status({ uploaded: 2_000, bitrate: 8_000, peers: 5, peers_served: 2 }, 1_000),
    );
    const b = status({ bitrate: 16_000, peers: 3, peers_served: 1 });
    const totals = computeTotals([
      {
        summary: summary({ occupiedSessions: 2, maxSessions: 8, viewers: 3, memoryResident: 100 }),
        streams: [],
        statuses: [a, null],
      },
      {
        summary: summary({ occupiedSessions: 1, maxSessions: 4, viewers: 1, memoryResident: 50 }),
        streams: [],
        statuses: [b],
      },
    ]);
    expect(totals).toEqual({
      download: 3_000,
      upload: 2_000,
      peers: 8,
      peersServed: 3,
      sessions: 3,
      maxSessions: 12,
      viewers: 4,
      memory: 150,
    });
  });

  it("reports no limit when any engine is unlimited, and falls back to the stream list", () => {
    const streams = parseStreamList({ streams: [{ network: "ace", id: ID, clients: 2 }] }, "old");
    const totals = computeTotals([
      {
        summary: summary({ occupiedSessions: 1, maxSessions: 8, viewers: 0 }),
        streams: [],
        statuses: [],
      },
      { summary: null, streams, statuses: [] },
    ]);
    expect(totals.sessions).toBe(2);
    expect(totals.maxSessions).toBeNull();
    expect(totals.viewers).toBe(2);
    expect(totals.memory).toBeNull();
  });

  it("is all null before any engine answers", () => {
    const totals = computeTotals([{ summary: null, streams: null, statuses: [] }]);
    expect(Object.values(totals).every((value) => value === null)).toBe(true);
  });
});

describe("names and badges", () => {
  it("prefers the title, else a shortened id", () => {
    const [entry] = parseStreamList({ streams: [{ network: "ace", id: ID }] }, "home");
    if (!entry) throw new Error("no entry");
    expect(streamName(entry)).toBe("cid:0123…4567");
    expect(shortId("demo-broadcast")).toBe("demo-broadcast");
    expect(shortId("12R813tVL89596Gs7ZZzu69PJGfA1ayFy9S9nbRBXKtr5iJpZGo")).toBe("12R8…pZGo");
    expect(streamName(entry, status({ metadata: { title: "Synthetic" } }))).toBe("Synthetic");
  });

  it("maps phases to pills", () => {
    expect(stateBadge(status({}))).toEqual({ label: "Playing", tone: "ok" });
    expect(stateBadge(status({ stalled: true })).label).toBe("Stalled");
    expect(stateBadge(status({ normalization: { state: "recovering" } })).label).toBe("Recovering");
    expect(stateBadge(status({ phase: "connecting" })).label).toBe("Connecting");
    expect(stateBadge(status({ phase: "failed" })).tone).toBe("bad");
  });
});

describe("parseEngineSummary", () => {
  it("reads sessions and memory, with null for missing counters", () => {
    expect(
      parseEngineSummary({
        version: "1.5.0",
        memory: { allocator: "system" },
        sessions: { active_sessions: 2, viewers: 3, occupied_sessions: 2, max_sessions: null },
      }),
    ).toEqual({
      version: "1.5.0",
      uptimeSeconds: null,
      activeSessions: 2,
      viewers: 3,
      occupiedSessions: 2,
      maxSessions: null,
      memoryResident: null,
      cast: null,
      broadcasts: null,
      traffic: null,
    });
  });

  it("reads traffic totals by kind, keeping unknown rates null", () => {
    const kind = { downloaded: 10, uploaded: 4, download_rate: null, upload_rate: 2 };
    const traffic = parseEngineSummary({
      traffic: { played: kind, seeding: kind, broadcast: { downloaded: 7 }, total: kind },
    }).traffic;
    expect(traffic?.played).toEqual({
      downloaded: 10,
      uploaded: 4,
      downloadRate: null,
      uploadRate: 2,
    });
    expect(traffic?.broadcast).toEqual({
      downloaded: 7,
      uploaded: null,
      downloadRate: null,
      uploadRate: null,
    });
    // A partial object (a kind missing) reads as no traffic at all, so totals fall back.
    expect(parseEngineSummary({ traffic: { played: kind } }).traffic).toBeNull();
  });

  it("reads whether casting is on", () => {
    expect(parseEngineSummary({ features: { cast: false } }).cast).toBe(false);
    expect(parseEngineSummary({ features: { cast: true } }).cast).toBe(true);
    expect(parseEngineSummary({ features: {} }).cast).toBeNull();
  });
});
