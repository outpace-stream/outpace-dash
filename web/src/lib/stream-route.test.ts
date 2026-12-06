import { afterEach, describe, expect, it, vi } from "vitest";

import { backoffMs, fetchStreamRoute } from "@/lib/stream-route";

function stub(answers: Record<string, () => Response>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const key = Object.keys(answers).find((suffix) => url.endsWith(suffix));
    return key ? (answers[key] as () => Response)() : new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("fetchStreamRoute", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("passes the search on and returns the body", async () => {
    const fetchMock = stub({ "/log?since=4": () => Response.json({ entries: [] }) });
    expect(await fetchStreamRoute("home", "ace", "cid:x", "log", { search: "?since=4" })).toEqual({
      state: "ok",
      body: { entries: [] },
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/e/home/streams/ace/cid%3Ax/log?since=4");
  });

  it("reads a bare 404 with a live status as an older engine", async () => {
    stub({ "/status": () => Response.json({ phase: "playing" }) });
    expect(await fetchStreamRoute("home", "ace", "cid:x", "pieces")).toEqual({
      state: "unsupported",
    });
  });

  it("reads a bare 404 with a 404 status as an ended stream", async () => {
    stub({});
    expect(await fetchStreamRoute("home", "ace", "cid:x", "log")).toEqual({ state: "ended" });
  });

  it("throws a 404 the proxy explains", async () => {
    stub({
      "/pieces": () =>
        Response.json({ error: { code: "unknown_engine", message: "gone" } }, { status: 404 }),
    });
    await expect(fetchStreamRoute("home", "ace", "cid:x", "pieces")).rejects.toThrow("gone");
  });
});

describe("backoffMs", () => {
  it("doubles after each failure, up to the cap", () => {
    expect(backoffMs(2_000, 0)).toBe(2_000);
    expect(backoffMs(2_000, 1)).toBe(4_000);
    expect(backoffMs(2_000, 3)).toBe(16_000);
    expect(backoffMs(2_000, 50)).toBe(30_000);
  });
});
