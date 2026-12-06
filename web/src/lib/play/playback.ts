/**
 * Browser playback decisions, kept free of hls.js (types only) so tests and the main bundle never
 * load it: which playback path to use, which codecs the browser cannot decode, and when to give
 * up on in-browser playback and show Copy URL / Open in VLC / Cast instead.
 *
 * The engine's HLS copies the source codecs. Chrome and Firefox cannot play AC-3/E-AC-3 or MPEG
 * Layer II audio, and most cannot play HEVC. The engine's status route carries no codec fields,
 * so detection uses the codecs hls.js finds in the media and the browser's own answers.
 */
import { endedReasonText, type PlayStatus } from "@/lib/play/api";

export type PlaybackPath = "mse" | "native" | "none";

export interface PlaybackEnvironment {
  /** `MediaSource` or `ManagedMediaSource` exists (hls.js can run). */
  hasMediaSource: boolean;
  /** `video.canPlayType('application/vnd.apple.mpegurl')`. */
  nativeHls: string;
}

/**
 * hls.js wherever Media Source Extensions exist, since it exposes the stream's codecs; native
 * HLS (Safari on older iPhones) only without them. Some Chrome and Android builds claim native
 * HLS support, which would lose codec detection, so MSE is checked first.
 */
export function choosePlaybackPath(env: PlaybackEnvironment): PlaybackPath {
  if (env.hasMediaSource) return "mse";
  if (hasNativeHls(env)) return "native";
  return "none";
}

function hasNativeHls(env: PlaybackEnvironment): boolean {
  return env.nativeHls === "probably" || env.nativeHls === "maybe";
}

/**
 * Whether a codec fallback on the MSE path should first retry once on native HLS. Safari has
 * both, and its native player decodes codecs (AC-3, E-AC-3, HEVC) that its MSE may refuse.
 */
export function shouldRetryNative(
  env: PlaybackEnvironment,
  path: PlaybackPath,
  reason: FallbackReason,
): boolean {
  return path === "mse" && reason.kind === "codec" && hasNativeHls(env);
}

export function currentEnvironment(video?: HTMLVideoElement): PlaybackEnvironment {
  const scope = globalThis as unknown as Record<string, unknown>;
  const element = video ?? document.createElement("video");
  return {
    hasMediaSource:
      typeof scope.MediaSource === "function" || typeof scope.ManagedMediaSource === "function",
    nativeHls: element.canPlayType("application/vnd.apple.mpegurl"),
  };
}

export interface TrackCodec {
  kind: "audio" | "video";
  /** As hls.js reports it, for example `avc1.64001f`, `mp4a.40.2`, `ac-3`, `hvc1.1.6.L93.B0`. */
  codec: string;
  /** MIME container, for example `video/mp4` or `audio/mpeg`. */
  container: string;
}

/** A readable name for a codec string. */
export function codecLabel(codec: string): string {
  const value = codec.toLowerCase();
  if (value === "ac-3" || value === "ac3") return "AC-3 audio";
  if (value === "ec-3" || value === "eac3") return "E-AC-3 audio";
  if (value.startsWith("hvc1") || value.startsWith("hev1")) return "HEVC (H.265) video";
  if (value.startsWith("avc1") || value.startsWith("avc3")) return "H.264 video";
  if (value === "mp3" || value === "mp4a.40.34" || value === "mp4a.6b" || value === "mp4a.69") {
    return "MPEG audio";
  }
  if (value.startsWith("mp4a")) return "AAC audio";
  return codec;
}

/** Tracks whose codec the browser reports it cannot decode. */
export function unsupportedTracks(
  tracks: TrackCodec[],
  isTypeSupported: (type: string) => boolean,
): TrackCodec[] {
  return tracks.filter((track) => {
    if (!track.codec) return false;
    // hls.js may report several codecs for one track, comma separated.
    const codecs = track.codec.split(",").map((codec) => codec.trim());
    return !codecs.every((codec) => isTypeSupported(`${track.container};codecs="${codec}"`));
  });
}

export type FallbackReason =
  /** The browser cannot decode the stream's audio or video. */
  | {
      kind: "codec";
      detail: string;
      /** Only the audio is unplayable, so the engine's audio normalization would fix it. */
      audio?: boolean;
    }
  /** The source is an external HLS origin, which the dashboard does not relay. */
  | { kind: "origin" }
  /** This browser has neither MSE nor native HLS. */
  | { kind: "browser" }
  /** Playback failed for another reason; an outside player may still work. */
  | { kind: "error"; detail: string };

/** hls.js error details that mean the media cannot be decoded here. */
const CODEC_ERRORS = new Set([
  "manifestIncompatibleCodecsError",
  "bufferAddCodecError",
  "bufferIncompatibleCodecsError",
  "bufferAppendError",
]);

/** Maps a hls.js error detail to a codec fallback, or null for other errors. */
export function codecFallbackForHlsError(details: string): FallbackReason | null {
  if (!CODEC_ERRORS.has(details)) return null;
  return { kind: "codec", detail: "The browser refused the stream's audio or video format." };
}

/** `MediaError` codes: 3 is MEDIA_ERR_DECODE, 4 is MEDIA_ERR_SRC_NOT_SUPPORTED. */
export function codecFallbackForMediaError(code: number | undefined): FallbackReason | null {
  if (code === 3) {
    return { kind: "codec", detail: "The browser could not decode the stream." };
  }
  if (code === 4) {
    return { kind: "codec", detail: "The browser does not support the stream's format." };
  }
  return null;
}

/** The fallback for tracks found unsupported, or null when every track plays. */
export function codecFallbackForTracks(unsupported: TrackCodec[]): FallbackReason | null {
  if (unsupported.length === 0) return null;
  const labels = [...new Set(unsupported.map((track) => codecLabel(track.codec)))];
  return {
    kind: "codec",
    detail: `This browser cannot play ${labels.join(" or ")}.`,
    audio: unsupported.every((track) => track.kind === "audio"),
  };
}

const PARSING_CODECS: Record<string, { label: string; audio: boolean }> = {
  "EC-3": { label: "E-AC-3 audio", audio: true },
  "AC-3": { label: "AC-3 audio", audio: true },
  HEVC: { label: "HEVC (H.265) video", audio: false },
};

/**
 * hls.js refuses some MPEG-TS codecs while parsing (`Unsupported EC-3 in M2TS found`); that
 * arrives as a fragment parsing error, not a codec error.
 */
export function codecFallbackForParsingError(message: string): FallbackReason | null {
  const match = /Unsupported (\S+) in M2TS/.exec(message);
  if (!match?.[1]) return null;
  const known = PARSING_CODECS[match[1]];
  return {
    kind: "codec",
    detail: `This browser cannot play ${known?.label ?? match[1]}.`,
    audio: known?.audio ?? false,
  };
}

/**
 * hls.js drops an MPEG-TS audio track the browser cannot play (AC-3 outside Safari and Edge)
 * without an error, leaving video with no sound. A stream with video and no audio track is
 * flagged so the viewer can open it elsewhere.
 */
export function missingAudio(tracks: TrackCodec[]): boolean {
  return tracks.some((track) => track.kind === "video") && !tracks.some((t) => t.kind === "audio");
}

/** The fallback offered when the audio track went missing. */
export const MISSING_AUDIO: FallbackReason = {
  kind: "codec",
  detail: "The stream's audio is in a format this browser cannot play (often AC-3).",
  audio: true,
};

export type ManifestFailure =
  | { kind: "fallback"; reason: FallbackReason }
  /**
   * A direct manifest load from the engine's public URL got no status: CORS, the engine's host
   * guard, an unreachable host or an external origin. The player diagnoses which.
   */
  | { kind: "direct-blocked" }
  | { kind: "error"; status: number | null; code: string | null; message: string };

/**
 * Classifies a failed manifest request from its status and body. The proxy answers a redirect
 * to an external HLS origin with 502 `external_redirect`. A `direct` load (straight from the
 * engine's public URL) that fails with no status is `direct-blocked`: the browser reports a CORS
 * refusal and an unreachable host the same way.
 */
export function classifyManifestFailure(
  status: number | null,
  error: { code: string | null; message: string },
  direct = false,
): ManifestFailure {
  if (direct && (status === 0 || status === null)) return { kind: "direct-blocked" };
  if (status === 502 && error.code === "external_redirect") {
    return { kind: "fallback", reason: { kind: "origin" } };
  }
  return { kind: "error", status, code: error.code, message: error.message };
}

/**
 * Which manifest load failures hls.js should retry: the engine's 503 while HLS warms up. On a
 * direct load, a request with no status (CORS refusal or unreachable host) is retried only once:
 * each retry is a real request that starts or joins a session on the engine, and the viewer
 * should learn quickly that the engine needs the dashboard's origin. `blockedRetries` counts only
 * the earlier no-status retries, so 503 retries while the stream warms up do not use it up.
 */
export function shouldRetryManifest(
  status: number | undefined,
  isTimeout: boolean,
  direct = false,
  blockedRetries = 0,
): boolean {
  if (isTimeout || status === 503) return true;
  if (status === 0 || status === undefined) return !direct || blockedRetries < 1;
  return false;
}

/** Path suffix to hand to an outside player: TS for a swarm, the HLS URL for an origin. */
export function outsideSuffix(reason: FallbackReason): string {
  return reason.kind === "origin" ? ".m3u8" : "";
}

/** The message for a stream that ended, with the engine's reason when it gave one. */
export function endedMessage(reason: string | null): string {
  return `The stream ended. ${endedReasonText(reason)}`.trim();
}

/**
 * The error shown after hls.js gave up mid-playback (`details` is its error detail), given the
 * stream's latest status: usually the stream ended on the engine, and its reason says why.
 */
export function stoppedError(
  latest: PlayStatus | null,
  details: string,
): { message: string; code: string | null } {
  if (latest?.phase === "ended") return { message: endedMessage(latest.reason), code: null };
  if (latest?.phase === "failed") {
    return {
      message: latest.error?.message ?? "The stream failed.",
      code: latest.error?.code ?? null,
    };
  }
  return { message: `Playback stopped (${details}).`, code: null };
}
