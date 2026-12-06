import { describe, expect, it, vi } from "vitest";

import {
  HISTORY_BREAK_MS,
  HISTORY_CAPACITY,
  HISTORY_MIN_GAP_MS,
  HISTORY_WINDOW_MS,
  type HistorySample,
  StreamHistory,
  sampleFromStatus,
  summarize,
} from "@/lib/stream-history";
import { parseStatus } from "@/lib/streams";

function sample(t: number, values: Partial<HistorySample> = {}): HistorySample {
  return {
    t,
    down: 1_000,
    up: 100,
    peers: 4,
    served: 1,
    buffer: 2_000,
    lag: 3_000,
    uploaded: t,
    ...values,
  };
}

describe("sampleFromStatus", () => {
  it("takes rates in bits per second, buffer and lag in milliseconds", () => {
    const status = {
      ...parseStatus(
        {
          phase: "playing",
          bitrate: 2_000_000,
          peers: 6,
          peers_served: 2,
          buffer_ms: 4_000,
          uploaded: 10,
          lag: { head_pieces: 3, head_ms: 4_500 },
        },
        1_000,
      ),
      uploadRate: 50_000,
    };
    expect(sampleFromStatus(status)).toEqual({
      t: 1_000,
      down: 2_000_000,
      up: 400_000,
      peers: 6,
      served: 2,
      buffer: 4_000,
      lag: 4_500,
      uploaded: 10,
    });
  });

  it("reads a stream at the live edge as zero lag, and unknown fields as null", () => {
    const edge = parseStatus({ lag: { head_pieces: 0, head_ms: null } }, 1);
    expect(sampleFromStatus(edge).lag).toBe(0);
    const short = sampleFromStatus(parseStatus({ phase: "resolving" }, 1));
    expect(short).toMatchObject({ down: null, up: null, buffer: null, lag: null });
  });
});

describe("StreamHistory", () => {
  it("keeps one sample per second, bounded by count and time", () => {
    const history = new StreamHistory();
    const listener = vi.fn();
    history.subscribe(listener);
    history.push("a", sample(1_000));
    history.push("a", sample(1_500, { peers: 9 }));
    expect(history.getView().samples).toHaveLength(1);
    expect(history.getView().samples[0]?.peers).toBe(9);
    for (let i = 1; i <= HISTORY_CAPACITY + 50; i++) history.push("a", sample(1_000 + i * 1_000));
    const { samples } = history.getView();
    expect(samples.length).toBeLessThanOrEqual(HISTORY_CAPACITY);
    const span = (samples.at(-1)?.t ?? 0) - (samples[0]?.t ?? 0);
    expect(span).toBeLessThanOrEqual(HISTORY_WINDOW_MS);
    expect(listener).toHaveBeenCalled();
  });

  it("drops samples older than the window when updates are sparse", () => {
    const history = new StreamHistory();
    history.push("a", sample(0));
    history.push("a", sample(HISTORY_WINDOW_MS / 2));
    history.push("a", sample(HISTORY_WINDOW_MS + 1_000));
    // Each long pause leaves an empty sample just after the last one, drawn as a break.
    expect(history.getView().samples.map((s) => [s.t, s.down])).toEqual([
      [HISTORY_WINDOW_MS / 2, 1_000],
      [HISTORY_WINDOW_MS / 2 + HISTORY_MIN_GAP_MS, null],
      [HISTORY_WINDOW_MS + 1_000, 1_000],
    ]);
  });

  it("marks an outage longer than five seconds as a break, not a bridged line", () => {
    const history = new StreamHistory();
    history.push("a", sample(1_000));
    history.push("a", sample(2_000));
    history.push("a", sample(2_000 + HISTORY_BREAK_MS));
    expect(history.getView().samples.map((s) => s.down)).toEqual([1_000, 1_000, 1_000]);
    history.push("a", sample(3_000 + 2 * HISTORY_BREAK_MS));
    const samples = history.getView().samples;
    expect(samples.map((s) => s.down)).toEqual([1_000, 1_000, 1_000, null, 1_000]);
    expect(summarize(samples, "down")).toEqual({ latest: 1_000, min: 1_000, max: 1_000 });
  });

  it("starts over for another stream, a reset, or a restarted session", () => {
    const history = new StreamHistory();
    history.push("a", sample(1_000));
    history.push("a", sample(2_000));
    history.push("b", sample(3_000));
    expect(history.getView()).toMatchObject({ key: "b" });
    expect(history.getView().samples).toHaveLength(1);
    history.push("b", sample(4_000, { uploaded: 1 }));
    expect(history.getView().samples).toHaveLength(1);
    history.reset("b");
    expect(history.getView()).toEqual({ key: "b", samples: [] });
    const view = history.getView();
    history.reset("b");
    expect(history.getView()).toBe(view);
  });
});

describe("summarize", () => {
  it("gives latest, min and max, skipping unknown samples", () => {
    const samples = [
      sample(1, { buffer: 3 }),
      sample(2, { buffer: null }),
      sample(3, { buffer: 1 }),
      sample(4, { buffer: 2 }),
    ];
    expect(summarize(samples, "buffer")).toEqual({ latest: 2, min: 1, max: 3 });
    expect(summarize([sample(1, { lag: null })], "lag")).toEqual({
      latest: null,
      min: null,
      max: null,
    });
    expect(summarize([], "down")).toEqual({ latest: null, min: null, max: null });
  });
});
