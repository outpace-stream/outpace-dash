import { describe, expect, it } from "vitest";

import {
  castError,
  parseStarted,
  parseStatus,
  parseTargets,
  playFailure,
  targetPath,
  transportLabel,
  transportTone,
} from "./api";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";

describe("cast parsing", () => {
  it("reads targets, dropping entries without an id and repeats", () => {
    const parsed = parseTargets(
      {
        targets: [
          { id: "a1", name: "TV", manufacturer: "Example", model: "", address: "192.0.2.1" },
          { id: "a1", name: "Again" },
          { name: "No id" },
          { id: "b2" },
          "junk",
        ],
        age_secs: 7,
      },
      1_000,
    );
    expect(parsed).toEqual({
      targets: [
        { id: "a1", name: "TV", manufacturer: "Example", model: null, address: "192.0.2.1" },
        { id: "b2", name: "b2", manufacturer: null, model: null, address: null },
      ],
      ageSecs: 7,
      receivedAt: 1_000,
    });
    expect(() => parseTargets({})).toThrow("Unexpected response");
  });

  it("reads status with and without an active cast", () => {
    expect(
      parseStatus({
        target: "a1",
        transport_state: "PLAYING",
        transport_status: "OK",
        speed: "1",
        cast: {
          network: "ace",
          id: ID,
          url: "http://192.0.2.10:6878/cast/s/x.ts",
          stream_connections: 1,
        },
        fetching: true,
      }),
    ).toEqual({
      transportState: "PLAYING",
      transportStatus: "OK",
      speed: "1",
      cast: {
        network: "ace",
        id: ID,
        url: "http://192.0.2.10:6878/cast/s/x.ts",
        streamConnections: 1,
      },
      fetching: true,
    });
    expect(parseStatus({ transport_state: "STOPPED", cast: null })).toMatchObject({
      transportState: "STOPPED",
      cast: null,
      fetching: false,
    });
  });

  it("reads a play answer", () => {
    expect(parseStarted({ target: "a1", network: "ace", id: ID, url: null })).toEqual({
      target: "a1",
      network: "ace",
      id: ID,
      url: null,
    });
    expect(() => parseStarted({ target: "a1" })).toThrow();
  });
});

describe("castError", () => {
  it("explains the engine's flat cast errors", () => {
    const error = castError(409, { error: "loopback_bind", message: "x" });
    expect(error.kind).toBe("failed");
    expect(error.code).toBe("loopback_bind");
    expect(error.message).toContain("OUTPACE_BIND");
    expect(castError(404, { error: "unknown_target" }).kind).toBe("failed");
    expect(castError(500, { error: "new_code", message: "from the engine" }).message).toBe(
      "from the engine",
    );
  });

  it("appends the engine's detail for renderer faults and refused ids", () => {
    expect(castError(502, { error: "renderer_fault", message: "UPnP 714" }).message).toBe(
      "The renderer refused the command. UPnP 714",
    );
    expect(castError(502, { error: "renderer_http_error", message: "HTTP 500" }).message).toBe(
      "The renderer answered with an HTTP error. HTTP 500",
    );
    expect(castError(400, { error: "invalid_id", message: "not hex" }).message).toBe(
      "The engine cannot cast this stream id. not hex",
    );
    // Other codes keep only the friendly text.
    expect(castError(409, { error: "no_peers", message: "detail" }).message).toBe(
      "No peers were found for this stream.",
    );
  });

  it("reads a bare 404 as an engine without cast routes", () => {
    expect(castError(404, null).kind).toBe("unsupported");
    expect(castError(404, "Not Found").kind).toBe("unsupported");
  });

  it("keeps proxy envelopes on the shared classification", () => {
    const error = castError(502, { error: { code: "engine_unreachable", message: "refused" } });
    expect(error.kind).toBe("unreachable");
    expect(castError(404, { error: { code: "unknown_engine" } }).kind).toBe("failed");
  });
});

describe("cast helpers", () => {
  it("explains a proxy timeout during a cold start", () => {
    const timeout = castError(504, { error: { code: "engine_timeout", message: "slow" } });
    expect(playFailure(timeout)).toContain("Check the renderer's status and retry");
    expect(playFailure(timeout)).not.toContain("carries on");
    expect(playFailure(castError(502, { error: "renderer_fault" }))).toBe(
      "The renderer refused the command.",
    );
  });

  it("encodes target ids into one segment", () => {
    expect(targetPath("a/b", "play")).toBe("/cast/targets/a%2Fb/play");
  });

  it("labels transport states", () => {
    expect(transportTone("PLAYING")).toBe("ok");
    expect(transportTone("TRANSITIONING")).toBe("info");
    expect(transportTone("PAUSED_PLAYBACK")).toBe("warn");
    expect(transportTone(null)).toBe("neutral");
    expect(transportLabel("NO_MEDIA_PRESENT")).toBe("no media present");
    expect(transportLabel(null)).toBe("unknown");
  });
});
