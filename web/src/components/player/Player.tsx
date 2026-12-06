import type Hls from "hls.js";
import type { BufferCodecsData, ErrorData, HlsConfig } from "hls.js";
import { LoaderCircle, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { PlaybackFallback } from "@/components/player/PlaybackFallback";
import { Button } from "@/components/ui/button";
import type { Engine } from "@/lib/engines";
import { type Phase, parseErrorBody, proxyUrl, streamPath, usePlayStatus } from "@/lib/play/api";
import {
  choosePlaybackPath,
  classifyManifestFailure,
  codecFallbackForHlsError,
  codecFallbackForMediaError,
  codecFallbackForParsingError,
  codecFallbackForTracks,
  currentEnvironment,
  type FallbackReason,
  MISSING_AUDIO,
  missingAudio,
  shouldRetryManifest,
  type TrackCodec,
  unsupportedTracks,
} from "@/lib/play/playback";
import { cn } from "@/lib/utils";

/** hls.js is a lazy chunk: the main bundle does not carry it. */
function loadHls(): Promise<typeof Hls> {
  // The full build: the light one cannot parse AC-3 or HEVC in MPEG-TS, which hides the very
  // codecs this player needs to detect.
  return import("hls.js").then((module) => module.default);
}

type View =
  | { state: "loading" }
  | { state: "playing" }
  | { state: "buffering" }
  | { state: "error"; message: string; code: string | null }
  | { state: "fallback"; reason: FallbackReason };

const PHASE_TEXT: Record<Phase, string> = {
  resolving: "Resolving the stream",
  connecting: "Connecting to peers",
  buffering: "Buffering the first media",
  playing: "Waiting for the first HLS segment",
  failed: "Start failed",
  ended: "Stream ended",
};

/** The engine's manifest request blocks while a stream starts and answers 503 until HLS is ready. */
const MANIFEST_POLICY: Partial<HlsConfig> = {
  manifestLoadPolicy: {
    default: {
      maxTimeToFirstByteMs: Number.POSITIVE_INFINITY,
      maxLoadTimeMs: 90_000,
      timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 },
      errorRetry: {
        maxNumRetry: 30,
        retryDelayMs: 1_000,
        maxRetryDelayMs: 2_000,
        shouldRetry: (config, count, isTimeout, response) =>
          count < (config?.maxNumRetry ?? 0) && shouldRetryManifest(response?.code, isTimeout),
      },
    },
  },
};

function supportedType(type: string): boolean {
  const scope = globalThis as unknown as {
    MediaSource?: { isTypeSupported(type: string): boolean };
    ManagedMediaSource?: { isTypeSupported(type: string): boolean };
  };
  const source = scope.MediaSource ?? scope.ManagedMediaSource;
  return source ? source.isTypeSupported(type) : false;
}

function tracksOf(data: BufferCodecsData): TrackCodec[] {
  const tracks: TrackCodec[] = [];
  for (const kind of ["audio", "video"] as const) {
    const track = data[kind];
    if (track?.codec) tracks.push({ kind, codec: track.codec, container: track.container });
  }
  return tracks;
}

/** The manifest error body, readable from the XHR loader hls.js uses by default. */
function responseBody(details: unknown): string {
  try {
    if (
      details instanceof XMLHttpRequest &&
      (details.responseType === "" || details.responseType === "text")
    ) {
      return details.responseText;
    }
  } catch {
    // Not readable.
  }
  return "";
}

export interface PlayerProps {
  engine: Engine;
  network: string;
  selector: string;
  /** Shown above the video; the stream's title from its status when known. */
  title?: string;
  onClose?: () => void;
  /** Cover the whole screen on a phone (below the `sm` breakpoint). Default true. */
  phoneFullscreen?: boolean;
  className?: string;
}

/**
 * In-browser player for an engine's native HLS (`/streams/{network}/{selector}.m3u8`) through the
 * dashboard proxy. Uses hls.js (lazy-loaded) wherever MSE exists, native HLS otherwise. Shows the
 * start phase while loading, and a fallback with the engine's own URL when the browser cannot
 * decode the stream or the source is an external HLS origin.
 */
export function Player({
  engine,
  network,
  selector,
  title,
  onClose,
  phoneFullscreen = true,
  className,
}: PlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<() => void>(() => {});
  /**
   * Whether this attempt has seen the stream in a running phase. The engine keeps a failed start's
   * record for about a minute, so a failure only counts once it follows this attempt's own start;
   * a fast failure reaches the player through the manifest answer instead.
   */
  const sawRunningRef = useRef(false);
  const [view, setView] = useState<View>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  /** Video plays but hls.js dropped the audio track as unplayable. */
  const [silent, setSilent] = useState(false);
  const status = usePlayStatus(engine.id, network, selector, view.state !== "fallback");

  /** Ends playback (and hls.js retries) and shows a final state. */
  const finish = useCallback((next: View) => {
    stopRef.current();
    setView(next);
  }, []);

  useEffect(() => {
    void attempt;
    const video = videoRef.current;
    if (!video) return;
    let cancelled = false;
    let hls: Hls | null = null;
    let mediaRecoveries = 0;
    sawRunningRef.current = false;
    setSilent(false);
    setView({ state: "loading" });

    const src = proxyUrl(engine.id, streamPath(network, selector, ".m3u8"));
    const path = choosePlaybackPath(currentEnvironment(video));

    const stop = () => {
      cancelled = true;
      hls?.destroy();
      hls = null;
      video.pause();
      // Dropping the source closes the requests, so the engine sees the viewer leave.
      video.removeAttribute("src");
      video.load();
    };
    stopRef.current = stop;

    const play = () => {
      video.play().catch(() => {
        // Autoplay with sound was refused: start muted, the viewer can unmute.
        if (cancelled) return;
        video.muted = true;
        video.play().catch(() => {});
      });
    };
    const onPlaying = () => !cancelled && setView({ state: "playing" });
    const onWaiting = () =>
      !cancelled &&
      setView((current) => (current.state === "playing" ? { state: "buffering" } : current));
    const onMediaError = () => {
      if (cancelled || hls) return; // hls.js reports its own media errors.
      const reason = codecFallbackForMediaError(video.error?.code) ?? {
        kind: "error" as const,
        detail: "The browser could not open the stream.",
      };
      // Native HLS also reports a failed manifest as "not supported", so stay generic.
      finish({
        state: "fallback",
        reason:
          path === "native"
            ? { kind: "error", detail: "The browser could not play the stream." }
            : reason,
      });
    };
    video.addEventListener("playing", onPlaying);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("error", onMediaError);

    if (path === "none") {
      setView({ state: "fallback", reason: { kind: "browser" } });
    } else if (path === "native") {
      video.src = src;
      play();
    } else {
      loadHls()
        .then((HlsClass) => {
          if (cancelled) return;
          if (!HlsClass.isSupported()) {
            finish({ state: "fallback", reason: { kind: "browser" } });
            return;
          }
          const instance = new HlsClass({ ...MANIFEST_POLICY, backBufferLength: 30 });
          hls = instance;
          instance.on(HlsClass.Events.BUFFER_CODECS, (_event, data) => {
            const tracks = tracksOf(data);
            const reason = codecFallbackForTracks(unsupportedTracks(tracks, supportedType));
            if (reason) finish({ state: "fallback", reason });
            else if (missingAudio(tracks)) setSilent(true);
          });
          instance.on(HlsClass.Events.ERROR, (_event, data: ErrorData) => {
            if (cancelled) return;
            const codec =
              codecFallbackForHlsError(data.details) ??
              (data.details === "fragParsingError"
                ? codecFallbackForParsingError(data.error?.message ?? "")
                : null);
            if (codec && (data.fatal || data.details !== "bufferAppendError")) {
              finish({ state: "fallback", reason: codec });
              return;
            }
            if (!data.fatal) return;
            if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 1) {
              mediaRecoveries += 1;
              instance.recoverMediaError();
              return;
            }
            if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR) {
              finish({
                state: "fallback",
                reason: { kind: "codec", detail: "The browser could not decode the stream." },
              });
              return;
            }
            const code = data.response?.code ?? null;
            if (data.details.startsWith("manifest")) {
              const failure = classifyManifestFailure(
                code,
                parseErrorBody(code, responseBody(data.networkDetails)),
              );
              finish(
                failure.kind === "fallback"
                  ? { state: "fallback", reason: failure.reason }
                  : { state: "error", message: failure.message, code: failure.code },
              );
              return;
            }
            finish({ state: "error", message: `Playback stopped (${data.details}).`, code: null });
          });
          instance.attachMedia(video);
          instance.loadSource(src);
          play();
        })
        .catch(() => {
          if (!cancelled)
            finish({ state: "error", message: "The player failed to load.", code: null });
        });
    }

    return () => {
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("error", onMediaError);
      stop();
    };
  }, [engine.id, network, selector, attempt, finish]);

  // A start that fails or ends shows the engine's typed reason instead of a spinner.
  const phase = status.data?.phase ?? null;
  useEffect(() => {
    if (view.state !== "loading" && view.state !== "buffering") return;
    if (phase !== null && phase !== "failed" && phase !== "ended") sawRunningRef.current = true;
    if (!sawRunningRef.current) return;
    if (phase === "failed") {
      const error = status.data?.error;
      finish({
        state: "error",
        message: error?.message ?? "The stream failed to start.",
        code: error?.code ?? null,
      });
    } else if (phase === "ended") {
      finish({
        state: "error",
        message: `The stream ended (${status.data?.reason ?? "unknown reason"}).`,
        code: null,
      });
    }
  }, [phase, status.data, view.state, finish]);

  const heading = title ?? status.data?.title ?? selector;
  const loadingText =
    view.state === "loading" ? (phase ? PHASE_TEXT[phase] : "Starting the stream") : "Buffering";

  return (
    <section
      aria-label="Player"
      data-testid="player"
      className={cn(
        "flex min-w-0 flex-col overflow-hidden bg-card text-card-foreground",
        phoneFullscreen
          ? "fixed inset-0 z-50 h-dvh sm:static sm:z-auto sm:h-auto sm:rounded-xl sm:border"
          : "rounded-xl border",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2 border-b px-3 py-2">
        <p className="min-w-0 flex-1 truncate text-sm font-medium" title={heading}>
          {heading}
        </p>
        <span className="shrink-0 text-xs text-muted-foreground">{engine.name}</span>
        {onClose ? (
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Close player"
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        ) : null}
      </div>
      <div
        className={cn(
          "relative min-h-0 bg-black",
          view.state === "fallback"
            ? "hidden"
            : phoneFullscreen
              ? "flex-1 sm:aspect-video sm:max-h-[70dvh] sm:flex-none"
              : "aspect-video max-h-[70dvh]",
        )}
      >
        {/* biome-ignore lint/a11y/useMediaCaption: live streams carry no caption track */}
        <video
          ref={videoRef}
          // The browser's own spinner would sit on top of the start phase, so controls appear
          // once media plays.
          controls={view.state === "playing" || view.state === "buffering"}
          playsInline
          className="size-full object-contain"
        />
        {view.state === "loading" || view.state === "buffering" ? (
          <div
            role="status"
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white"
          >
            <LoaderCircle aria-hidden className="size-6 animate-spin" />
            <span>{loadingText}</span>
          </div>
        ) : null}
        {view.state === "error" ? (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center text-sm text-white"
          >
            <p className="max-w-md break-words">
              {view.message}
              {view.code ? (
                <span className="block text-xs text-white/70">({view.code})</span>
              ) : null}
            </p>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setAttempt((n) => n + 1);
                void status.refetch();
              }}
            >
              <RotateCcw aria-hidden />
              Try again
            </Button>
          </div>
        ) : null}
      </div>
      {silent && view.state !== "fallback" ? (
        <div
          role="status"
          className="flex min-w-0 flex-wrap items-center gap-2 border-t px-3 py-2 text-xs"
        >
          <span className="min-w-0 flex-1 text-muted-foreground">
            No playable audio: the stream's audio is likely in a format this browser cannot play.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => finish({ state: "fallback", reason: MISSING_AUDIO })}
          >
            Open outside
          </Button>
        </div>
      ) : null}
      {view.state === "fallback" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <PlaybackFallback
            engine={engine}
            network={network}
            selector={selector}
            reason={view.reason}
          />
        </div>
      ) : null}
    </section>
  );
}
