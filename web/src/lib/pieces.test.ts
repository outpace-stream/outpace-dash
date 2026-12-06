import { describe, expect, it } from "vitest";

import {
  countStates,
  describeWindow,
  markerIndex,
  parsePieceWindow,
  readyAhead,
} from "@/lib/pieces";

const doc = {
  network: "ace",
  id: "cid:0123456789abcdef0123456789abcdef01234567",
  window: {
    from: 1184,
    to: 1215,
    pos: 1200,
    delivered: 1199,
    head: 1214,
    last: 1215,
    live_first: 1100,
    live_last: 1214,
    truncated: false,
    states: "pppppppppppppppphhhhhhrrhrrmrmmm",
    counts: { played: 16, have: 7, requested: 5, evicted: 0, missing: 4 },
    in_flight: [
      [1206, 1],
      [1207, 1],
      [1209, 2],
      [1210, 1],
      [1212, 1],
    ],
    age_ms: 40,
  },
};

describe("parsePieceWindow", () => {
  it("reads the documented example", () => {
    const window = parsePieceWindow(doc);
    expect(window).not.toBeNull();
    if (!window) return;
    expect(window.states).toHaveLength(32);
    expect(window.states[0]).toBe("played");
    expect(window.states[16]).toBe("have");
    expect(window.states[22]).toBe("requested");
    expect(window.states[27]).toBe("missing");
    expect(window.counts).toEqual({ played: 16, have: 7, requested: 5, evicted: 0, missing: 4 });
    expect(window.inFlight.get(1209)).toBe(2);
    expect(window.liveFirst).toBe(1100);
    expect(window.ageMs).toBe(40);
    expect(readyAhead(window)).toBe(6);
  });

  it("reads a null window (still starting) and junk as null", () => {
    expect(parsePieceWindow({ window: null })).toBeNull();
    expect(parsePieceWindow({ window: { from: 5, to: 2, pos: 3, states: "" } })).toBeNull();
    expect(parsePieceWindow("nope")).toBeNull();
  });

  it("counts states itself when counts are missing, and reads unknown codes as missing", () => {
    const window = parsePieceWindow({
      window: { from: 10, to: 14, pos: 11, states: "pexhr", delivered: null },
    });
    expect(window?.states).toEqual(["played", "evicted", "missing", "have", "requested"]);
    expect(window?.counts).toEqual(
      countStates(["played", "evicted", "missing", "have", "requested"]),
    );
    expect(window?.delivered).toBeNull();
    expect(window?.head).toBeNull();
  });
});

describe("markers and summary", () => {
  it("skips markers outside the described window", () => {
    const window = parsePieceWindow(doc);
    if (!window) throw new Error("no window");
    expect(markerIndex(window, 1200)).toBe(16);
    expect(markerIndex(window, 1183)).toBeNull();
    expect(markerIndex(window, 1216)).toBeNull();
    expect(markerIndex(window, null)).toBeNull();
  });

  it("describes the window in words", () => {
    const window = parsePieceWindow({ ...doc, window: { ...doc.window, truncated: true } });
    if (!window) throw new Error("no window");
    const text = describeWindow(window);
    expect(text).toContain("Pieces 1184 to 1215: 16 played, 7 held, 5 requested, 4 missing.");
    expect(text).toContain("Playback position 1200, 6 held pieces ready after it.");
    expect(text).toContain("Live head 1214.");
    expect(text).toContain("truncated");
    expect(text).not.toContain("evicted");
  });
});
