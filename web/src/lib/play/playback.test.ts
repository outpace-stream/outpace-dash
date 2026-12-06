import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlayStatus } from "@/lib/play/api";

import {
  choosePlaybackPath,
  classifyManifestFailure,
  codecFallbackForHlsError,
  codecFallbackForMediaError,
  codecFallbackForParsingError,
  codecFallbackForTracks,
  codecLabel,
  currentEnvironment,
  endedMessage,
  missingAudio,
  outsideSuffix,
  shouldRetryManifest,
  shouldRetryNative,
  stoppedError,
  unsupportedTracks,
} from "@/lib/play/playback";

/** A Chrome-like answer: H.264 and AAC yes, AC-3, E-AC-3 and HEVC no. */
function chromeLike(type: string): boolean {
  return /avc1|mp4a\.40\.2|audio\/mpeg;codecs="mp3"/.test(type);
}

describe("choosePlaybackPath", () => {
  it("prefers hls.js wherever MSE exists, even when native HLS is claimed", () => {
    expect(choosePlaybackPath({ hasMediaSource: true, nativeHls: "maybe" })).toBe("mse");
    expect(choosePlaybackPath({ hasMediaSource: true, nativeHls: "" })).toBe("mse");
  });

  it("uses native HLS only without MSE", () => {
    expect(choosePlaybackPath({ hasMediaSource: false, nativeHls: "probably" })).toBe("native");
    expect(choosePlaybackPath({ hasMediaSource: false, nativeHls: "" })).toBe("none");
  });
});

describe("codec detection", () => {
  it("flags AC-3, E-AC-3 and HEVC the browser refuses", () => {
    const tracks = [
      { kind: "video" as const, codec: "hvc1.1.6.L93.B0", container: "video/mp4" },
      { kind: "audio" as const, codec: "ac-3", container: "audio/mp4" },
    ];
    const bad = unsupportedTracks(tracks, chromeLike);
    expect(bad).toHaveLength(2);
    expect(codecFallbackForTracks(bad)).toEqual({
      kind: "codec",
      detail: "This browser cannot play HEVC (H.265) video or AC-3 audio.",
      audio: false,
    });
    expect(codecFallbackForTracks(bad.filter((track) => track.kind === "audio"))).toMatchObject({
      audio: true,
    });
  });

  it("passes H.264 with AAC", () => {
    const tracks = [
      { kind: "video" as const, codec: "avc1.64001f", container: "video/mp4" },
      { kind: "audio" as const, codec: "mp4a.40.2", container: "audio/mp4" },
    ];
    expect(unsupportedTracks(tracks, chromeLike)).toEqual([]);
    expect(codecFallbackForTracks([])).toBeNull();
  });

  it("checks every codec of a multi-codec track and ignores empty codecs", () => {
    const track = { kind: "video" as const, codec: "avc1.64001f,ec-3", container: "video/mp4" };
    expect(unsupportedTracks([track], chromeLike)).toEqual([track]);
    expect(unsupportedTracks([{ ...track, codec: "" }], chromeLike)).toEqual([]);
  });

  it("names codecs", () => {
    expect(codecLabel("ec-3")).toBe("E-AC-3 audio");
    expect(codecLabel("hev1.2.4.L120.B0")).toBe("HEVC (H.265) video");
    expect(codecLabel("mp3")).toBe("MPEG audio");
    expect(codecLabel("mp4a.40.2")).toBe("AAC audio");
    expect(codecLabel("opus")).toBe("opus");
  });

  it("treats hls.js buffer codec errors and decode errors as codec fallbacks", () => {
    expect(codecFallbackForHlsError("bufferAddCodecError")?.kind).toBe("codec");
    expect(codecFallbackForHlsError("bufferAppendError")?.kind).toBe("codec");
    expect(codecFallbackForHlsError("manifestIncompatibleCodecsError")?.kind).toBe("codec");
    expect(codecFallbackForHlsError("fragLoadError")).toBeNull();
    // MPEG Layer II is labelled mp3 by hls.js: only the decoder notices.
    expect(codecFallbackForMediaError(3)?.kind).toBe("codec");
    expect(codecFallbackForMediaError(4)?.kind).toBe("codec");
    expect(codecFallbackForMediaError(2)).toBeNull();
    expect(codecFallbackForMediaError(undefined)).toBeNull();
  });
});

describe("codecs hls.js refuses or drops", () => {
  it("reads MPEG-TS parsing refusals", () => {
    expect(codecFallbackForParsingError("Unsupported EC-3 in M2TS found")).toEqual({
      kind: "codec",
      detail: "This browser cannot play E-AC-3 audio.",
      audio: true,
    });
    expect(codecFallbackForParsingError("Unsupported HEVC in M2TS found")).toMatchObject({
      audio: false,
    });
    expect(codecFallbackForParsingError("Failed to find demuxer")).toBeNull();
  });

  it("flags video with its audio track dropped", () => {
    const video = { kind: "video" as const, codec: "avc1.64001f", container: "video/mp4" };
    const audio = { kind: "audio" as const, codec: "mp4a.40.2", container: "audio/mp4" };
    expect(missingAudio([video])).toBe(true);
    expect(missingAudio([video, audio])).toBe(false);
    expect(missingAudio([audio])).toBe(false);
  });
});

describe("manifest failures", () => {
  it("shows the origin fallback for an external redirect", () => {
    expect(
      classifyManifestFailure(502, { code: "external_redirect", message: "redirected" }),
    ).toEqual({ kind: "fallback", reason: { kind: "origin" } });
    expect(outsideSuffix({ kind: "origin" })).toBe(".m3u8");
    expect(outsideSuffix({ kind: "codec", detail: "" })).toBe("");
  });

  it("keeps engine errors typed", () => {
    expect(classifyManifestFailure(502, { code: "engine_unreachable", message: "down" })).toEqual({
      kind: "error",
      status: 502,
      code: "engine_unreachable",
      message: "down",
    });
    expect(classifyManifestFailure(422, { code: null, message: "no verified descriptor" })).toEqual(
      { kind: "error", status: 422, code: null, message: "no verified descriptor" },
    );
  });

  it("retries only while HLS warms up or the network blips", () => {
    expect(shouldRetryManifest(503, false)).toBe(true);
    expect(shouldRetryManifest(0, false)).toBe(true);
    expect(shouldRetryManifest(404, true)).toBe(true);
    expect(shouldRetryManifest(502, false)).toBe(false);
    expect(shouldRetryManifest(422, false)).toBe(false);
  });

  it("gives up quickly on a blocked direct load but keeps waiting through 503", () => {
    expect(shouldRetryManifest(0, false, true, 0)).toBe(true);
    expect(shouldRetryManifest(0, false, true, 1)).toBe(false);
    expect(shouldRetryManifest(undefined, false, true, 1)).toBe(false);
    expect(shouldRetryManifest(503, false, true, 20)).toBe(true);
    expect(shouldRetryManifest(0, true, true, 5)).toBe(true);
  });

  it("counts blocked direct retries apart from 503 retries", () => {
    // `blockedRetries` is the count of earlier no-status retries, not hls.js's total.
    expect(shouldRetryManifest(0, false, true, 0)).toBe(true);
    expect(shouldRetryManifest(undefined, false, true, 0)).toBe(true);
  });

  it("classifies a blocked direct manifest load", () => {
    const error = { code: null, message: "network error" };
    expect(classifyManifestFailure(0, error, true)).toEqual({ kind: "direct-blocked" });
    expect(classifyManifestFailure(null, error, true)).toEqual({ kind: "direct-blocked" });
    expect(classifyManifestFailure(0, error)).toMatchObject({ kind: "error" });
    expect(classifyManifestFailure(404, error, true)).toMatchObject({ kind: "error" });
  });
});

describe("native HLS retry after a codec fallback", () => {
  afterEach(() => vi.restoreAllMocks());

  const codec = {
    kind: "codec",
    detail: "This browser cannot play AC-3 audio.",
    audio: true,
  } as const;

  function videoAnswering(answer: CanPlayTypeResult) {
    const video = document.createElement("video");
    const canPlayType = vi.spyOn(video, "canPlayType").mockReturnValue(answer);
    return { video, canPlayType };
  }

  it.each(["probably", "maybe"] as const)(
    "retries on native when canPlayType says %s",
    (answer) => {
      const { video, canPlayType } = videoAnswering(answer);
      const env = currentEnvironment(video);
      expect(canPlayType).toHaveBeenCalledWith("application/vnd.apple.mpegurl");
      expect(shouldRetryNative(env, "mse", codec)).toBe(true);
    },
  );

  it("goes straight to the fallback without native HLS", () => {
    const { video } = videoAnswering("");
    expect(shouldRetryNative(currentEnvironment(video), "mse", codec)).toBe(false);
  });

  it("retries once: never from the native path, never for non-codec reasons", () => {
    const { video } = videoAnswering("probably");
    const env = currentEnvironment(video);
    expect(shouldRetryNative(env, "native", codec)).toBe(false);
    expect(shouldRetryNative(env, "mse", { kind: "origin" })).toBe(false);
    expect(shouldRetryNative(env, "mse", { kind: "error", detail: "x" })).toBe(false);
  });
});

describe("stoppedError", () => {
  const status = (patch: Partial<PlayStatus>): PlayStatus => ({
    phase: "playing",
    error: null,
    reason: null,
    stalled: false,
    peers: null,
    title: null,
    normalization: null,
    ...patch,
  });

  it("shows the engine's reason when the stream ended", () => {
    expect(
      stoppedError(status({ phase: "ended", reason: "source_ended" }), "levelLoadError"),
    ).toEqual({ message: "The stream ended. The source stopped producing media.", code: null });
    expect(endedMessage("other_reason")).toBe("The stream ended. Reason: other_reason.");
    expect(endedMessage(null)).toBe("The stream ended.");
  });

  it("shows the typed failure", () => {
    const failed = status({ phase: "failed", error: { code: "no_peers", message: "no peers" } });
    expect(stoppedError(failed, "levelLoadError")).toEqual({
      message: "no peers",
      code: "no_peers",
    });
  });

  it("falls back to the hls.js detail while the stream still runs or is unknown", () => {
    expect(stoppedError(status({}), "levelLoadError").message).toBe(
      "Playback stopped (levelLoadError).",
    );
    expect(stoppedError(null, "fragLoadError").message).toBe("Playback stopped (fragLoadError).");
  });
});
