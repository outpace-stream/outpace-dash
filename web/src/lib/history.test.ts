import { describe, expect, it } from "vitest";

import { emptyHistory, HISTORY_SAMPLES, pushSample, SAMPLE_MIN_GAP_MS } from "@/lib/history";

describe("pushSample", () => {
  it("keeps one sample per poll", () => {
    const first = pushSample(emptyHistory(), { download: 1, upload: 2 }, 1_000);
    expect(first.download).toEqual([1]);
    // A status answer from the same poll does not add a sample.
    expect(pushSample(first, { download: 5, upload: 5 }, 1_000 + SAMPLE_MIN_GAP_MS - 1)).toBe(
      first,
    );
    const second = pushSample(first, { download: null, upload: 3 }, 1_000 + SAMPLE_MIN_GAP_MS);
    expect(second.download).toEqual([1, null]);
    expect(second.upload).toEqual([2, 3]);
  });

  it("is bounded", () => {
    let history = emptyHistory();
    for (let i = 0; i < HISTORY_SAMPLES + 10; i++) {
      history = pushSample(history, { download: i, upload: i }, (i + 1) * SAMPLE_MIN_GAP_MS);
    }
    expect(history.download).toHaveLength(HISTORY_SAMPLES);
    expect(history.download[0]).toBe(10);
    expect(history.download.at(-1)).toBe(HISTORY_SAMPLES + 9);
  });
});
