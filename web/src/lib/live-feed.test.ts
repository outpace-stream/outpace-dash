import { describe, expect, it } from "vitest";

import {
  detailKeys,
  ENGINE_DETAIL_LIMIT,
  engineStreams,
  FEED_DETAIL_LIMIT,
  feedKey,
  listFromSnapshot,
  parseStreamDetail,
  rowKeyOf,
  statusFromFeed,
  summaryFromSnapshot,
} from "@/lib/live-feed";
import { parseStatus, streamKey } from "@/lib/streams";

const HEX = "0123456789abcdef0123456789abcdef01234567";

function entry(engineId: string, id: string) {
  return { engineId, network: "ace", id, key: streamKey(engineId, "ace", id) };
}

describe("engineStreams", () => {
  it("is true only for an engine followed through its own feed while the feed is open", () => {
    const link = { state: "connected", mode: "sse", error: null, retryMs: null } as const;
    expect(engineStreams("open", link)).toBe(true);
    expect(engineStreams("connecting", link)).toBe(false);
    expect(engineStreams("open", { ...link, mode: "poll" })).toBe(false);
    expect(engineStreams("open", { ...link, state: "unsupported", mode: "poll" })).toBe(false);
    expect(engineStreams("open", { ...link, state: "reconnecting" })).toBe(false);
    expect(engineStreams("open", undefined)).toBe(false);
  });
});

describe("keys", () => {
  it("maps rows to feed keys and stream messages back to rows", () => {
    expect(feedKey(entry("home", `cid:${HEX}`))).toBe(`home:ace:cid:${HEX}`);
    expect(rowKeyOf("home", `ace:cid:${HEX}`)).toBe(`home/ace/cid:${HEX}`);
    expect(rowKeyOf("home", null)).toBeNull();
    expect(rowKeyOf("home", "no-network")).toBeNull();
  });
});

describe("detailKeys", () => {
  const live = (engine: string) => engine !== "nas";

  it("asks for live engines' rows in row order, at most eight per engine", () => {
    const rows = [
      ...Array.from({ length: 10 }, (_, i) => entry("home", `s${i}`)),
      entry("nas", "x"),
      entry("work", "y"),
    ];
    const keys = detailKeys(rows, null, live);
    expect(keys.filter((key) => key.startsWith("home:"))).toHaveLength(ENGINE_DETAIL_LIMIT);
    expect(keys[0]).toBe("home:ace:s0");
    expect(keys).toContain("work:ace:y");
    expect(keys.some((key) => key.startsWith("nas:"))).toBe(false);
  });

  it("keeps the order when the selection changes, unless the selection is past the limit", () => {
    const rows = Array.from({ length: 10 }, (_, i) => entry("home", `s${i}`));
    expect(detailKeys(rows, rows[3]?.key ?? null, live)).toEqual(detailKeys(rows, null, live));
    const far = detailKeys(rows, rows[9]?.key ?? null, live);
    expect(far[0]).toBe("home:ace:s9");
    expect(far).toHaveLength(ENGINE_DETAIL_LIMIT);
  });

  it("stays within the server's limit per browser", () => {
    const rows = Array.from({ length: 6 }, (_, e) =>
      Array.from({ length: 8 }, (_, i) => entry(`e${e}`, `s${i}`)),
    ).flat();
    expect(detailKeys(rows, null, () => true)).toHaveLength(FEED_DETAIL_LIMIT);
  });
});

describe("snapshot mapping", () => {
  const data = {
    engine: {
      active_sessions: 2,
      viewers: 3,
      occupied_sessions: 2,
      max_sessions: null,
      peers: 6,
      download_bps: 1,
      upload_bps: 1,
    },
    streams: [
      {
        network: "ace",
        id: `cid:${HEX}`,
        clients: 2,
        client_list: [{ address: "192.168.1.20", since: 1, output: "ts" }],
        metadata: { title: "Synthetic", bitrate: 1, categories: [] },
        phase: "playing",
        peers: 6,
      },
    ],
  };

  it("reads the stream list like GET /streams", () => {
    const list = listFromSnapshot(data, "home");
    expect(list).toHaveLength(1);
    expect(list?.[0]).toMatchObject({ key: `home/ace/cid:${HEX}`, clients: 2 });
    expect(listFromSnapshot({ engine: {} }, "home")).toBeNull();
  });

  it("merges session counts over the last /engine answer, keeping memory and features", () => {
    const previous = {
      version: "1.5.0",
      uptimeSeconds: 10,
      activeSessions: 1,
      viewers: 1,
      occupiedSessions: 1,
      maxSessions: 8,
      memoryResident: 212,
      cast: false,
      broadcasts: true,
      traffic: null,
    };
    expect(summaryFromSnapshot(previous, data)).toEqual({
      ...previous,
      activeSessions: 2,
      viewers: 3,
      occupiedSessions: 2,
      maxSessions: null,
    });
    expect(summaryFromSnapshot(undefined, data)).toMatchObject({
      memoryResident: null,
      viewers: 3,
    });
    expect(summaryFromSnapshot(previous, {})).toBe(previous);
  });

  it("takes traffic totals from the snapshot, keeping the last ones when it has none", () => {
    const kind = { downloaded: 100, uploaded: 50, download_rate: 10, upload_rate: 5 };
    const traffic = { played: kind, seeding: kind, broadcast: kind, total: kind };
    const live = summaryFromSnapshot(undefined, { engine: { ...data.engine, traffic } });
    expect(live?.traffic?.total).toEqual({
      downloaded: 100,
      uploaded: 50,
      downloadRate: 10,
      uploadRate: 5,
    });
    expect(summaryFromSnapshot(live, data)?.traffic).toBe(live?.traffic);
  });
});

describe("statusFromFeed", () => {
  it("takes the upload rate from upload_bps, in bytes per second", () => {
    const status = statusFromFeed({ phase: "playing", bitrate: 800, upload_bps: 8_000 }, 5);
    expect(status.uploadRate).toBe(1_000);
    expect(status.bitrate).toBe(800);
    expect(status.fetchedAt).toBe(5);
    expect(status.outputs).toBeNull();
    expect(statusFromFeed({ outputs: ["ts", "cast", 3] }, 5).outputs).toEqual(["ts", "cast"]);
  });

  it("falls back to download_bps and to the uploaded counter", () => {
    const previous = parseStatus({ uploaded: 1_000 }, 0);
    const status = statusFromFeed({ download_bps: 640, uploaded: 3_000 }, 2_000, previous);
    expect(status.bitrate).toBe(640);
    expect(status.uploadRate).toBe(1_000);
  });
});

describe("parseStreamDetail", () => {
  it("reads status and peers, and a null status for an ended stream", () => {
    const detail = parseStreamDetail("home", `ace:cid:${HEX}`, {
      network: "ace",
      id: `cid:${HEX}`,
      status: { phase: "playing" },
      peers: [{ address: "192.0.2.9:8621", direction: "out" }],
    });
    expect(detail).toMatchObject({
      key: `home/ace/cid:${HEX}`,
      network: "ace",
      id: `cid:${HEX}`,
      status: { phase: "playing" },
    });
    expect(detail?.peers).toHaveLength(1);
    expect(parseStreamDetail("home", "ace:x", { status: null, peers: [] })?.status).toBeNull();
    expect(parseStreamDetail("home", null, {})).toBeNull();
  });
});
