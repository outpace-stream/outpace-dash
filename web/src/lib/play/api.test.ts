import { describe, expect, it } from "vitest";

import {
  parseEngineFeatures,
  parseErrorBody,
  parsePlayStatus,
  parseSearchPage,
  parseStartResponse,
  proxyUrl,
  publicUrl,
  streamPath,
  vlcLink,
} from "@/lib/play/api";

const ID = "0123456789abcdef0123456789abcdef01234567";
const KEY = "0123456789abcdef".repeat(4);

describe("urls", () => {
  it("builds proxied and public stream URLs with readable selectors", () => {
    expect(proxyUrl("home", streamPath("ace", `cid:${ID}`, ".m3u8"))).toBe(
      `/e/home/streams/ace/cid:${ID}.m3u8`,
    );
    expect(streamPath("ace", `key:${KEY}~my-channel`, "/status")).toBe(
      `streams/ace/key:${KEY}~my-channel/status`,
    );
    expect(publicUrl("http://192.168.1.10:6878/", streamPath("ace", `ih:${ID}`))).toBe(
      `http://192.168.1.10:6878/streams/ace/ih:${ID}`,
    );
    expect(publicUrl(null, "streams/ace/x")).toBeNull();
    expect(vlcLink("http://h:6878/streams/ace/x")).toBe("vlc://http://h:6878/streams/ace/x");
  });
});

describe("parseErrorBody", () => {
  it("reads engine, proxy and search errors and plain text", () => {
    expect(parseErrorBody(404, '{"error":{"code":"no_peers","message":"nobody"}}')).toEqual({
      status: 404,
      code: "no_peers",
      message: "nobody",
    });
    expect(parseErrorBody(503, '{"result":null,"error":"search_busy"}').code).toBe("search_busy");
    expect(parseErrorBody(422, "no verified descriptor\n")).toEqual({
      status: 422,
      code: null,
      message: "no verified descriptor",
    });
    expect(parseErrorBody(500, "").message).toBe("HTTP 500");
  });
});

describe("start responses", () => {
  it("reads 200 and 202 status bodies", () => {
    const started = parseStartResponse(
      202,
      JSON.stringify({ network: "ace", id: `cid:${ID}`, phase: "resolving", error: null }),
    );
    expect(started).toMatchObject({
      kind: "started",
      pending: true,
      status: { phase: "resolving" },
    });
    expect(parseStartResponse(200, "{}")).toMatchObject({ kind: "started", pending: false });
  });

  it("recognizes an HLS origin and typed failures", () => {
    expect(parseStartResponse(409, '{"error":{"code":"origin_hls"}}')).toEqual({
      kind: "origin_hls",
    });
    expect(
      parseStartResponse(503, '{"error":{"code":"capacity","message":"session cap reached"}}'),
    ).toEqual({
      kind: "error",
      error: { status: 503, code: "capacity", message: "session cap reached" },
    });
  });
});

describe("parsePlayStatus", () => {
  it("reads phase, error, title and normalization", () => {
    expect(
      parsePlayStatus({
        phase: "failed",
        error: { code: "no_peers", message: "no peer is sharing this stream" },
        peers: 0,
        metadata: { title: "Synthetic Demo", bitrate: null, categories: [] },
        normalization: { generation: 1, state: "ready", failure: null },
      }),
    ).toEqual({
      phase: "failed",
      error: { code: "no_peers", message: "no peer is sharing this stream" },
      reason: null,
      stalled: false,
      peers: 0,
      title: "Synthetic Demo",
      normalization: "ready",
    });
  });

  it("tolerates unknown phases and junk", () => {
    expect(parsePlayStatus({ phase: "warping" }).phase).toBeNull();
    expect(parsePlayStatus(null)).toMatchObject({ phase: null, title: null, peers: null });
  });
});

describe("parseEngineFeatures", () => {
  it("reads search, cast, managed HLS and audio normalization", () => {
    expect(
      parseEngineFeatures({
        features: {
          search: true,
          cast: false,
          managed_hls: true,
          audio_normalization: { enabled: true, hls: true, live: false },
        },
      }),
    ).toEqual({ search: true, cast: false, managedHls: true, audioNormalization: true });
    expect(parseEngineFeatures({})).toEqual({
      search: null,
      cast: null,
      managedHls: false,
      audioNormalization: false,
    });
    expect(parseEngineFeatures({ features: { search: false } }).search).toBe(false);
  });
});

describe("parseSearchPage", () => {
  it("keeps groups with valid items and drops the rest", () => {
    const page = parseSearchPage({
      result: {
        total: 2,
        results: [
          {
            name: "Synthetic group",
            items: [
              {
                infohash: ID.toUpperCase(),
                name: "Synthetic Demo 1",
                categories: ["sports", 3],
                bitrate: 2_450_000,
                status: 2,
                availability: 0.9,
                disabled: false,
              },
              { infohash: "short", name: "bad" },
            ],
          },
          { name: "Empty group", items: [{ infohash: 5 }] },
          "junk",
        ],
      },
      error: null,
    });
    expect(page.total).toBe(2);
    expect(page.groups).toHaveLength(1);
    expect(page.groups[0]?.items).toEqual([
      {
        infohash: ID,
        name: "Synthetic Demo 1",
        categories: ["sports"],
        bitrate: 2_450_000,
        status: 2,
        availability: 0.9,
        disabled: false,
      },
    ]);
  });
});
