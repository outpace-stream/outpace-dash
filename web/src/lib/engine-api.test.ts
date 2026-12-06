import { afterEach, describe, expect, it, vi } from "vitest";

import { EngineApiError, engineUrl, getEngineJson, killStream } from "@/lib/engine-api";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("engineUrl", () => {
  it("encodes each segment so a key id with a slash stays one segment", () => {
    expect(engineUrl("home", "streams", "ace", "key:abc/label", "status")).toBe(
      "/e/home/streams/ace/key%3Aabc%2Flabel/status",
    );
    expect(engineUrl("home", "streams", "ace", ID)).toBe(
      "/e/home/streams/ace/cid%3A0123456789abcdef0123456789abcdef01234567",
    );
  });
});

describe("getEngineJson", () => {
  it("surfaces the proxy's typed error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json(
          { error: { code: "engine_unreachable", message: "connection refused" } },
          { status: 502 },
        ),
      ),
    );
    const error = await getEngineJson("/e/home/streams").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EngineApiError);
    expect(error).toMatchObject({
      status: 502,
      code: "engine_unreachable",
      message: "connection refused",
    });
  });

  it("reads 404 as null only when allowed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    expect(await getEngineJson("/e/home/engine", { allowNotFound: true })).toBeNull();
    await expect(getEngineJson("/e/home/engine")).rejects.toMatchObject({ status: 404 });
  });

  it("rejects a non-JSON success (an app page instead of the engine)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>", { headers: { "content-type": "text/html" } })),
    );
    await expect(getEngineJson("/e/home/streams")).rejects.toBeInstanceOf(EngineApiError);
  });
});

describe("killStream", () => {
  it("sends DELETE to the encoded stream path and accepts 204 and 404", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    await killStream("home", "ace", ID);
    await killStream("home", "ace", ID);
    expect(fetchMock).toHaveBeenCalledWith(
      "/e/home/streams/ace/cid%3A0123456789abcdef0123456789abcdef01234567",
      { method: "DELETE" },
    );
  });

  it("fails on a server error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("stream cleanup failed", { status: 500 })),
    );
    await expect(killStream("home", "ace", ID)).rejects.toMatchObject({
      status: 500,
      message: "stream cleanup failed",
    });
  });
});
