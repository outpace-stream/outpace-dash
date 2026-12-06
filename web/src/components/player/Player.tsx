import type Hls from "hls.js";
import type { BufferCodecsData, ErrorData, HlsConfig } from "hls.js";
import { LoaderCircle, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { PlaybackFallback } from "@/components/player/PlaybackFallback";
import { Button } from "@/components/ui/button";
import type { Engine } from "@/lib/engines";
import {
  fetchPlayStatus,
  isTerminal,
  type Phase,
  parseErrorBody,
  proxyUrl,
  streamPath,
  usePlayStatus,
} from "@/lib/play/api";
import {
  choosePlaybackPath,
  classifyManifestFailure,
  codecFallbackForHlsError,
  codecFallbackForMediaError,
  codecFallbackForParsingError,
  codecFallbackForTracks,
  currentEnvironment,
  endedMessage,
  type FallbackReason,
  MISSING_AUDIO,
  missingAudio,
  shouldRetryManifest,
  shouldRetryNative,
  stoppedError,
  type TrackCodec,
  unsupportedTracks,
} from "@/lib/play/playback";
import { cn } from "@/lib/utils";

/** hls.js is a lazy chunk: the main bundle does not carry it. */
function loadHls(): Promise<typeof Hls> {
  // The full build, not `hls.js/light`. Codec detection works in both; the full build is kept
  // because it plays AC-3 on browsers that decode it (Safari, Edge) and HEVC where hardware
  // decoding exists. The light build would play AC-3 streams silently and always fall back on
  // HEVC. It costs about 65 kB gzip, in this lazily loaded chunk only.
  return import("hls.js").then((module) => module.default);
}

let nextPlayerId = 0;

/** Narrow viewports, where the player covers the screen (below Tailwind's `sm`). */
const PHONE_QUERY = "(max-width: 639px)";

type View =
  | { state: "loading" }
  | { state: "playing" }
  | { state: "buffering" }
  | { state: "error"; message: string; code: string | null }
  | { state: "fallback"; reason: FallbackReason };

const PHASE_TEXT: Partial<Record<Phase, string>> = {
  resolving: "Resolving the stream",
  connecting: "Connecting to peers",
  buffering: "Buffering the first media",
  playing: "Waiting for the first HLS segment",
};

function endedView(reason: string | null): View {
  return { state: "error", message: endedMessage(reason), code: null };
}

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
  /**
   * Where focus goes when the phone overlay closes and the control that opened it is gone (the
   * Start panel's Play button, for example).
   */
  returnFocus?: () => HTMLElement | null;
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
  returnFocus,
  phoneFullscreen = true,
  className,
}: PlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [instance] = useState(() => nextPlayerId++);
  const stopRef = useRef<() => void>(() => {});
  /**
   * Whether this attempt has seen the stream in a running phase. The engine keeps a failed start's
   * record for about a minute, so a failure only counts once it follows this attempt's own start;
   * a fast failure reaches the player through the manifest answer instead.
   */
  const sawRunningRef = useRef(false);
  const [view, setView] = useState<View>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  /** This attempt hit a codec fallback on MSE and now tries the browser's native HLS once. */
  const [nativeRetry, setNativeRetry] = useState(false);
  /** The codec fallback that started the native retry, shown if that retry fails too. */
  const codecReasonRef = useRef<FallbackReason | null>(null);
  /** Video plays but hls.js dropped the audio track as unplayable. */
  const [silent, setSilent] = useState(false);
  const polling =
    view.state === "loading" || view.state === "buffering" || view.state === "playing";
  // Scoped to this player and attempt: never seeded from the Start panel's or a previous
  // attempt's answer, and kept polling through an old run's end until this attempt's start shows.
  const status = usePlayStatus(engine.id, network, selector, {
    enabled: polling,
    scope: `player-${instance}-${attempt}`,
    waitForStart: () => !sawRunningRef.current,
  });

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
    let disposed = false;
    let hls: Hls | null = null;
    let mediaRecoveries = 0;
    if (!nativeRetry) sawRunningRef.current = false;
    setSilent(false);
    setView({ state: "loading" });

    const src = proxyUrl(engine.id, streamPath(network, selector, ".m3u8"));
    const env = currentEnvironment(video);
    const path = nativeRetry ? "native" : choosePlaybackPath(env);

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

    const fallBack = (reason: FallbackReason) => {
      if (shouldRetryNative(env, path, reason)) {
        stop();
        codecReasonRef.current = reason;
        setNativeRetry(true);
        return;
      }
      finish({ state: "fallback", reason });
    };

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
      // Native HLS also reports a failed manifest as "not supported", so stay generic, unless
      // this is the native retry after a codec fallback.
      finish({
        state: "fallback",
        reason:
          path === "native"
            ? (codecReasonRef.current ?? {
                kind: "error",
                detail: "The browser could not play the stream.",
              })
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
            if (reason) fallBack(reason);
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
              fallBack(codec);
              return;
            }
            if (!data.fatal) return;
            if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && mediaRecoveries < 1) {
              mediaRecoveries += 1;
              instance.recoverMediaError();
              return;
            }
            if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR) {
              fallBack({ kind: "codec", detail: "The browser could not decode the stream." });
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
            // Often the stream ended on the engine (its playlist stops answering): show the
            // engine's reason when its status has one.
            stop();
            void fetchPlayStatus(engine.id, network, selector)
              .catch(() => null)
              .then((latest) => {
                if (!disposed) setView({ state: "error", ...stoppedError(latest, data.details) });
              });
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
      disposed = true;
      stop();
    };
  }, [engine.id, network, selector, attempt, nativeRetry, finish]);

  // A start that fails or ends shows the engine's typed reason instead of a spinner.
  const phase = status.data?.phase ?? null;
  useEffect(() => {
    if (!polling) return;
    if (phase !== null && !isTerminal(phase)) sawRunningRef.current = true;
    // An end seen before this attempt's start belongs to an earlier run.
    if (!sawRunningRef.current) return;
    if (phase === "failed") {
      const error = status.data?.error;
      finish({
        state: "error",
        message: error?.message ?? "The stream failed to start.",
        code: error?.code ?? null,
      });
    } else if (phase === "ended") {
      finish(endedView(status.data?.reason ?? null));
    }
  }, [phase, status.data, polling, finish]);

  // On a phone the player is a full-screen overlay: focus starts on Close, Escape closes it, and
  // focus returns to the control that opened it.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;
  const closable = onClose !== undefined;
  useEffect(() => {
    if (!phoneFullscreen || !closable) return;
    if (typeof window.matchMedia !== "function" || !window.matchMedia(PHONE_QUERY).matches) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCloseRef.current?.();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const target = trigger?.isConnected ? trigger : (returnFocusRef.current?.() ?? null);
      target?.focus();
    };
  }, [phoneFullscreen, closable]);

  const heading = title ?? status.data?.title ?? selector;
  const loadingText =
    view.state === "loading"
      ? ((phase && !isTerminal(phase) ? PHASE_TEXT[phase] : null) ?? "Starting the stream")
      : "Buffering";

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
            ref={closeRef}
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
                codecReasonRef.current = null;
                setNativeRetry(false);
                setAttempt((n) => n + 1);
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
