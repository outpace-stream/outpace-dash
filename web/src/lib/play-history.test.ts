import { describe, expect, it } from "vitest";

import { parseHistory } from "@/lib/play-history";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";

describe("parseHistory", () => {
  it("reads entries and skips malformed ones", () => {
    expect(
      parseHistory({
        entries: [
          { engine: "home", network: "ace", id: ID, name: "Synthetic", last_played: 5, plays: 2 },
          { engine: "home", network: "ace", id: ID, name: "", last_played: 4 },
          { engine: "home", network: "ace", id: ID },
          { engine: 1, network: "ace", id: ID, last_played: 3 },
          null,
        ],
      }),
    ).toEqual([
      { engine: "home", network: "ace", id: ID, name: "Synthetic", lastPlayed: 5, plays: 2 },
      { engine: "home", network: "ace", id: ID, name: null, lastPlayed: 4, plays: 1 },
    ]);
  });

  it("reads anything else as empty", () => {
    expect(parseHistory(null)).toEqual([]);
    expect(parseHistory({ entries: "x" })).toEqual([]);
  });
});
