import { afterEach, describe, expect, it, vi } from "vitest";

import {
  deleteHistory,
  type HistoryEntry,
  HistoryError,
  historyDeleteUrl,
  parseHistory,
  searchHistory,
  withoutRemoved,
} from "@/lib/play-history";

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

describe("removing history", () => {
  afterEach(() => vi.unstubAllGlobals());

  const entry = (engine: string, network: string, id: string): HistoryEntry => ({
    engine,
    network,
    id,
    name: null,
    lastPlayed: 1,
    plays: 1,
  });

  it("builds the delete URL with an encoded id", () => {
    expect(historyDeleteUrl({ engine: "home" })).toBe("/api/history?engine=home");
    expect(historyDeleteUrl({ engine: "home", target: { network: "ace", id: ID } })).toBe(
      "/api/history?engine=home&network=ace&id=cid%3A0123456789abcdef0123456789abcdef01234567",
    );
  });

  it("encodes a space as %20 and a plus as %2B, as the server decodes them", () => {
    expect(historyDeleteUrl({ engine: "home", target: { network: "ace", id: "a b+c" } })).toBe(
      "/api/history?engine=home&network=ace&id=a%20b%2Bc",
    );
    const long = "a".repeat(256);
    expect(historyDeleteUrl({ engine: "home", target: { network: "ace", id: long } })).toBe(
      `/api/history?engine=home&network=ace&id=${long}`,
    );
  });

  it("drops one entry, or every entry of one engine", () => {
    const entries = [
      entry("home", "ace", ID),
      entry("home", "bt", ID),
      entry("home", "ace", "ih:x"),
      entry("nas", "ace", ID),
    ];
    expect(withoutRemoved(entries, { engine: "home", target: { network: "ace", id: ID } })).toEqual(
      [entries[1], entries[2], entries[3]],
    );
    expect(withoutRemoved(entries, { engine: "home" })).toEqual([entries[3]]);
    expect(withoutRemoved(entries, { engine: "other" })).toEqual(entries);
  });

  it("sends DELETE and reports a missing entry as missing", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await deleteHistory({ engine: "home", target: { network: "ace", id: ID } })).toBe(
      "missing",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/history?engine=home"),
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("reports the server's message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: "history_unavailable", message: "history is unavailable: disabled" },
          { status: 503 },
        ),
      ),
    );
    const error = await deleteHistory({ engine: "home" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HistoryError);
    expect((error as HistoryError).message).toBe("history is unavailable: disabled");
    expect((error as HistoryError).unavailable).toBe(true);
  });
});

describe("searchHistory", () => {
  const entry = (name: string | null, engine = "home") => ({
    engine,
    network: "ace",
    id: "cid:0123456789abcdef0123456789abcdef01234567",
    name,
    lastPlayed: 1,
    plays: 1,
  });
  const rows = [entry("Canal Única 1"), entry("Canal 2", "nas"), entry(null)];
  const find = (query: string) => searchHistory(rows, query, (id) => `${id} server`);

  it("needs every word, in any order, case and accents", () => {
    expect(find("UNICA canal")).toEqual([rows[0]]);
    expect(find("canal nas")).toEqual([rows[1]]);
    expect(find("  ")).toEqual(rows);
    expect(find("nowhere")).toEqual([]);
  });

  it("looks in ids only for words long enough to mean one", () => {
    expect(find("canal 2")).toEqual([rows[1]]);
    expect(find("01234567")).toEqual(rows);
    expect(find("ace/cid:0123")).toEqual(rows);
  });
});
