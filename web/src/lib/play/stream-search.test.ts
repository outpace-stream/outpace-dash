import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchSearchSources,
  parseLegacyPage,
  parseSearchPage,
  SEARCH_PAGE_SIZE,
  type SearchSource,
  searchStreams,
  selectedSources,
  skippedAfter,
} from "@/lib/play/stream-search";

const ID = "0123456789abcdef0123456789abcdef01234567";

function answer(responses: Record<string, () => Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const path = String(input).replace("/e/home/", "").split("?")[0] ?? "";
    return responses[path]?.() ?? new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseSearchPage", () => {
  it("keeps playable results with their source and drops the rest", () => {
    const page = parseSearchPage(
      {
        results: [
          { source: "a", network: "ace", id: `ih:${ID}`, name: "One", categories: ["tv", 3] },
          { source: "b", network: "tvbus", id: "abc", name: "", group: "Group", disabled: true },
          { source: "b", network: "../x", id: "abc", name: "bad network" },
          { source: "b", network: "tvbus", id: "a b", name: "bad id" },
          "junk",
        ],
        sources: [
          { id: "a", name: "A", error: null, retry_after: null, more: true },
          { id: "b", name: "B", error: "search_timeout", retry_after: 30, more: false },
        ],
        next: "cursor",
      },
      1000,
    );
    expect(page.results).toEqual([
      {
        source: "a",
        network: "ace",
        selector: `ih:${ID}`,
        name: "One",
        categories: ["tv"],
        bitrate: null,
        disabled: false,
      },
      {
        source: "b",
        network: "tvbus",
        selector: "abc",
        name: "Group",
        categories: [],
        bitrate: null,
        disabled: true,
      },
    ]);
    expect(page.sources[0]).toMatchObject({ error: null, retryAt: null, more: true });
    expect(page.sources[1]).toMatchObject({ retryAt: 31_000, more: false });
    expect(page.sources[1]?.error).toMatch(/did not answer in time/);
    expect(page.next).toBe("cursor");
  });
});

describe("parseLegacyPage", () => {
  it("reads AceStream groups and pages while full", () => {
    const group = { name: "Group", items: [{ infohash: ID.toUpperCase() }, { infohash: "bad" }] };
    const full = { result: { total: 30, results: Array(SEARCH_PAGE_SIZE).fill(group) } };
    const first = parseLegacyPage(full, 0);
    expect(first.results).toHaveLength(SEARCH_PAGE_SIZE);
    expect(first.results[0]).toMatchObject({
      source: "acestream",
      network: "ace",
      selector: `ih:${ID}`,
      name: "Group",
    });
    expect(first.next).toBe("1");
    expect(parseLegacyPage(full, 1).next).toBeNull();
  });
});

describe("engines without search sources", () => {
  it("offers AceStream as the only source", async () => {
    answer({ engine: () => Response.json({ features: { search: true } }) });
    const { sources, legacy } = await fetchSearchSources("home");
    expect(legacy).toBe(true);
    expect(sources).toMatchObject([{ id: "acestream", enabled: true }]);
    answer({ engine: () => Response.json({}) });
    await expect(fetchSearchSources("home")).rejects.toThrow(/does not report/);
  });

  it("asks the old route, and reports its failure as the source's", async () => {
    const request = { query: "x", sources: ["acestream"], cursor: "2", legacy: true };
    const fetchMock = answer({
      search: () => Response.json({ result: { total: 0, results: [] } }),
    });
    await searchStreams("home", request);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `/e/home/search?query=x&page=2&page_size=${SEARCH_PAGE_SIZE}`,
    );
    answer({
      search: () =>
        Response.json(
          { result: null, error: "search_busy" },
          { status: 503, headers: { "Retry-After": "1" } },
        ),
    });
    const page = await searchStreams("home", request);
    expect(page.sources[0]?.error).toMatch(/already running/);
    expect(page.sources[0]?.retryAt).not.toBeNull();
    expect(page.next).toBe("2");
  });
});

describe("selectedSources", () => {
  const source = (id: string, enabled = true): SearchSource => ({
    id,
    name: id,
    enabled,
    env: null,
  });
  it("searches every enabled source that was not skipped, and never none", () => {
    const sources = [source("a"), source("b"), source("off", false)];
    expect(selectedSources(sources, [])).toEqual(["a", "b"]);
    expect(selectedSources(sources, ["a"])).toEqual(["b"]);
    expect(selectedSources(sources, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("keeps the saved choice of a source that is off or gone", () => {
    const sources = [source("a"), source("b"), source("off", false)];
    expect(skippedAfter(sources, ["off", "gone"], ["b"])).toEqual(["off", "gone", "a"]);
    expect(skippedAfter(sources, ["a", "off"], ["a", "b"])).toEqual(["off"]);
  });
});
