import { describe, expect, it } from "vitest";

import {
  filterLog,
  LOG_LIMIT,
  type LogPage,
  logSearch,
  mergeLog,
  parseLogEntry,
  parseLogPage,
  relativeTime,
  summarizeLogEntry,
} from "@/lib/stream-log";

function entry(seq: number, type = "stream_recovered", extra: Record<string, unknown> = {}) {
  return { seq, at_ms: 1_796_515_200_000 + seq * 1000, type, ...extra };
}

function page(
  entries: ReturnType<typeof entry>[],
  extra: Partial<{ last_seq: number; truncated: boolean; running: boolean }> = {},
): LogPage {
  return parseLogPage({
    network: "ace",
    id: "cid:0123456789abcdef0123456789abcdef01234567",
    capacity: 200,
    running: true,
    last_seq: entries.at(-1)?.seq ?? 0,
    truncated: false,
    entries,
    ...extra,
  });
}

const seqs = (state: { entries: { seq: number }[] }) => state.entries.map((e) => e.seq);

describe("parseLogPage", () => {
  it("reads the documented example and skips malformed entries", () => {
    const parsed = parseLogPage({
      running: true,
      last_seq: 44,
      truncated: false,
      entries: [
        { seq: 42, at_ms: 1_796_515_200_000, type: "stream_stalled", idle_ms: 10_400 },
        { seq: 43, at_ms: 1_796_515_203_000, type: "stream_recovered" },
        { seq: 44, at_ms: 1_796_515_204_000, type: "peer_joined", address: "192.0.2.7:8621" },
        { at_ms: 1, type: "no_seq" },
        "junk",
      ],
    });
    expect(parsed.lastSeq).toBe(44);
    expect(parsed.entries.map((e) => e.type)).toEqual([
      "stream_stalled",
      "stream_recovered",
      "peer_joined",
    ]);
    expect(parsed.entries[0]?.category).toBe("stalls");
    expect(parsed.entries[2]?.address).toBe("192.0.2.7:8621");
  });

  it("summarizes each type's payload", () => {
    const s = (value: Record<string, unknown>) => {
      const parsed = parseLogEntry({ seq: 1, at_ms: 0, ...value });
      if (!parsed) throw new Error("unparsed");
      return summarizeLogEntry(parsed);
    };
    expect(s({ type: "stream_phase", previous: "buffering", phase: "playing" })).toBe(
      "buffering → playing",
    );
    expect(s({ type: "stream_stalled", idle_ms: 10_400 })).toBe("No media for 10s");
    expect(s({ type: "stream_stalled", idle_ms: 9_500 })).toBe("No media for 9.5s");
    expect(s({ type: "upstream_reconnect", count: 1, total: 3 })).toBe("1 reconnect, 3 in total");
    expect(s({ type: "upstream_reconnect", count: 2, total: 5 })).toBe("2 reconnects, 5 in total");
    expect(s({ type: "peer_dropped", address: null })).toBe("address hidden");
    expect(s({ type: "peers_changed", joined: 18, dropped: 3 })).toBe("18 joined, 3 dropped");
    expect(
      s({
        type: "stream_stopped",
        reason: "failed",
        error: { code: "no_peers", message: "no peers found" },
      }),
    ).toBe("Session removed, failed: no_peers (no peers found)");
    expect(s({ type: "stream_stopped", reason: "source_ended", error: null })).toBe(
      "Session removed, source ended",
    );
  });
});

describe("mergeLog", () => {
  it("lists newest first and appends only newer entries", () => {
    const first = mergeLog(null, page([entry(1), entry(2), entry(3)]), 0);
    expect(seqs(first)).toEqual([3, 2, 1]);
    expect(logSearch(first)).toBe("?since=3");
    const next = mergeLog(first, page([entry(4), entry(6)]), 3);
    expect(seqs(next)).toEqual([6, 4, 3, 2, 1]);
    expect(next.lastSeq).toBe(6);
  });

  it("keeps the list when nothing is new", () => {
    const first = mergeLog(null, page([entry(1), entry(2)]), 0);
    const next = mergeLog(first, page([], { last_seq: 2 }), 2);
    expect(seqs(next)).toEqual([2, 1]);
    expect(next.lastSeq).toBe(2);
  });

  it("sends no since before anything was read", () => {
    expect(logSearch(null)).toBe("");
    expect(logSearch(mergeLog(null, page([]), 0))).toBe("");
  });

  it("appends a restarted engine's log: seqs are seeded from its start time in microseconds", () => {
    const firstRun = 1_796_515_100_000_000;
    const before = mergeLog(
      null,
      page([entry(firstRun + 1, "stream_started"), entry(firstRun + 2, "stream_stalled")]),
      0,
    );
    expect(logSearch(before)).toBe(`?since=${firstRun + 2}`);
    // The engine restarted an hour later: its whole new log lies above the old since.
    const secondRun = firstRun + 3_600_000_000;
    const after = mergeLog(
      before,
      page([entry(secondRun + 1, "stream_started"), entry(secondRun + 2, "stream_phase")]),
      firstRun + 2,
    );
    expect(seqs(after)).toEqual([secondRun + 2, secondRun + 1, firstRun + 2, firstRun + 1]);
    expect(after.lastSeq).toBe(secondRun + 2);
    expect(Number.isSafeInteger(after.lastSeq)).toBe(true);
  });

  it("starts over when the engine clock went back (last_seq below since)", () => {
    const before = mergeLog(null, page([entry(40), entry(41), entry(42)]), 0);
    // The engine reads since=42, above every seq it handed out, as 0 and sends its whole log.
    const after = mergeLog(before, page([entry(1), entry(2)]), 42);
    expect(seqs(after)).toEqual([2, 1]);
    expect(after.lastSeq).toBe(2);
    expect(logSearch(after)).toBe("?since=2");
    // An empty page (a freed log, or a restarted engine with nothing yet) keeps what was read.
    const empty = mergeLog(before, page([], { running: false }), 42);
    expect(seqs(empty)).toEqual([42, 41, 40]);
    expect(empty.running).toBe(false);
    expect(logSearch(empty)).toBe("?since=42");
  });

  it("starts over when an entry at or below since comes back", () => {
    const before = mergeLog(null, page([entry(5), entry(6)]), 0);
    const after = mergeLog(before, page([entry(3), entry(7)]), 6);
    expect(seqs(after)).toEqual([7, 3]);
  });

  it("keeps the engine's capacity", () => {
    const state = mergeLog(null, page([entry(1)]), 0);
    expect(state.capacity).toBe(200);
    expect(mergeLog(state, page([], { last_seq: 1 }), 1).capacity).toBe(200);
  });

  it("marks a gap where the engine dropped entries", () => {
    const first = mergeLog(null, page([entry(1), entry(2)]), 0);
    const next = mergeLog(first, page([entry(90), entry(91)], { truncated: true }), 2);
    expect(next.gaps).toEqual([90]);
    expect(mergeLog(next, page([entry(92)]), 91).gaps).toEqual([90]);
  });

  it("keeps at most LOG_LIMIT entries, the newest", () => {
    let state = mergeLog(null, page([]), 0);
    let seq = 0;
    for (let round = 0; round < 4; round++) {
      const batch = Array.from({ length: 150 }, () => entry(++seq));
      state = mergeLog(state, page(batch), state.lastSeq);
    }
    expect(state.entries).toHaveLength(LOG_LIMIT);
    expect(state.entries[0]?.seq).toBe(600);
    expect(state.entries.at(-1)?.seq).toBe(101);
    expect(state.trimmed).toBe(true);
  });

  it("drops duplicates by seq", () => {
    const first = mergeLog(null, page([entry(1), entry(2)]), 0);
    const next = mergeLog(first, page([entry(2), entry(3)], { last_seq: 3 }), 1);
    expect(seqs(next)).toEqual([3, 2, 1]);
  });
});

describe("filterLog and times", () => {
  it("hides the unselected categories", () => {
    const state = mergeLog(
      null,
      page([entry(1, "stream_started"), entry(2, "peer_joined"), entry(3, "stream_stalled")]),
      0,
    );
    expect(filterLog(state.entries, new Set(["peers"])).map((e) => e.seq)).toEqual([3, 1]);
    expect(filterLog(state.entries, new Set())).toHaveLength(3);
  });

  it("clamps future times to now", () => {
    expect(relativeTime(10_000, 5_000)).toBe("just now");
    expect(relativeTime(0, 42_000)).toBe("42s ago");
    expect(relativeTime(0, 3_720_000)).toBe("1h 2m ago");
  });
});
