import { describe, expect, it } from "vitest";

import { emptyHistory, HISTORY_SAMPLES, pushSample } from "@/lib/history";

describe("pushSample", () => {
  it("appends one sample per call", () => {
    const first = pushSample(emptyHistory(), { download: 1, upload: 2 });
    expect(first.download).toEqual([1]);
    const second = pushSample(first, { download: null, upload: 3 });
    expect(second.download).toEqual([1, null]);
    expect(second.upload).toEqual([2, 3]);
  });

  it("is bounded", () => {
    let history = emptyHistory();
    for (let i = 0; i < HISTORY_SAMPLES + 10; i++) {
      history = pushSample(history, { download: i, upload: i });
    }
    expect(history.download).toHaveLength(HISTORY_SAMPLES);
    expect(history.download[0]).toBe(10);
    expect(history.download.at(-1)).toBe(HISTORY_SAMPLES + 9);
  });
});
