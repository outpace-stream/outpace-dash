import type Hls from "hls.js";
import type { BufferCodecsData, ErrorData, HlsConfig } from "hls.js";
import {
  CircleStop,
  ExternalLink,
  LoaderCircle,
  PictureInPicture2,
  RotateCcw,
  Router,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { TvbusOff } from "@/components/play/TvbusOff";
import { CopyButton } from "@/components/player/CopyButton";
import { PlaybackFallback } from "@/components/player/PlaybackFallback";
import { Button } from "@/components/ui/button";
import type { Engine } from "@/lib/engines";
import {
  fetchEngineFeatures,
  fetchPlayStatus,
  isTerminal,
  type Phase,
  parseErrorBody,
  startStream,
  usePlayStatus,
} from "@/lib/play/api";
import {
  chooseManifestSource,
  clearProxyChoice,
  type DirectDiagnosis,
  dashboardOrigin,
  diagnoseDirectFailure,
  forceProxy,
  isProxyForced,
  probeReachable,
} from "@/lib/play/direct";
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
import { useTvbusOff } from "@/lib/play/tvbus";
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
  /** `offerProxy`: a direct load failed, so playing through the dashboard may still work. */
  | { state: "fallback"; reason: FallbackReason; offerProxy?: boolean }
  /** A direct load failed with no status; the player is working out why. */
  | { state: "checking" }
  /**
   * Direct video from the engine's public URL failed and the proxy is offered instead: the
   * engine refused this origin (`blocked`), or this browser cannot reach it (`unreachable`).
   */
  | { state: "direct-blocked"; cause: "blocked" | "unreachable" };

function isFailure(view: View): boolean {
  return view.state === "error" || view.state === "fallback" || view.state === "direct-blocked";
}

const PHASE_TEXT: Partial<Record<Phase, string>> = {
  resolving: "Resolving the stream",
  connecting: "Connecting to peers",
  buffering: "Buffering the first media",
  playing: "Waiting for the first HLS segment",
};

function endedView(reason: string | null): View {
  return { state: "error", message: endedMessage(reason), code: null };
}

/**
 * The view for a diagnosed direct failure. Native HLS (`native`) loads without a `crossorigin`
 * attribute, so CORS never blocks it: a reachable engine there gets the generic fallback, with
 * the proxy offered, instead of the CORS advice.
 */
function diagnosedView(diagnosis: DirectDiagnosis, native: boolean): View {
  switch (diagnosis.kind) {
    case "error":
      return { state: "error", message: diagnosis.message, code: diagnosis.code };
    case "origin":
      return { state: "fallback", reason: { kind: "origin" } };
    case "unreachable":
      return { state: "direct-blocked", cause: "unreachable" };
    case "blocked":
      return native
        ? {
            state: "fallback",
            reason: { kind: "error", detail: "The browser could not play the stream." },
            offerProxy: true,
          }
        : { state: "direct-blocked", cause: "blocked" };
  }
}

/**
 * The engine's manifest request blocks while a stream starts and answers 503 until HLS is ready.
 * A direct load gives up on a blocked (status 0) request after one retry; those retries are
 * counted apart from the 503 retries, which hls.js counts together.
 */
function manifestPolicy(direct: boolean): Partial<HlsConfig> {
  let blockedRetries = 0;
  return {
    manifestLoadPolicy: {
      default: {
        maxTimeToFirstByteMs: Number.POSITIVE_INFINITY,
        maxLoadTimeMs: 90_000,
        timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 },
        errorRetry: {
          maxNumRetry: 30,
          retryDelayMs: 1_000,
          maxRetryDelayMs: 2_000,
          shouldRetry: (config, count, isTimeout, response) => {
            if (count >= (config?.maxNumRetry ?? 0)) return false;
            const status = response?.code;
            const retry = shouldRetryManifest(status, isTimeout, direct, blockedRetries);
            if (retry && !isTimeout && (status === 0 || status === undefined)) blockedRetries += 1;
            return retry;
          },
        },
      },
    },
  };
}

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
  /** Stops playback in this browser (the inline header's Stop); the engine keeps the stream. */
  onClose?: () => void;
  /**
   * Where focus goes when the phone overlay closes and the control that opened it is gone (the
   * Start panel's Play button, for example).
   */
  returnFocus?: () => HTMLElement | null;
  /** Cover the whole screen on a phone (below the `sm` breakpoint). Default true. */
  phoneFullscreen?: boolean;
  /**
   * `popup`: shown in the shared player's pop-up, which brings its own header; fallbacks stay
   * compact. Changing it never reloads the stream.
   */
  variant?: "inline" | "popup";
  /** Shows a Pop out control in the inline header. */
  onPopOut?: () => void;
  /** The player's own address: shows a link that opens it in a new browser tab. */
  newTabHref?: string;
  /** Called when that link is followed, so the tab takes over from this player. */
  onNewTab?: () => void;
  /** Receives the media element, for controls outside the player (mute, fullscreen). */
  onVideo?: (video: HTMLVideoElement | null) => void;
  /** Receives the heading shown for the stream (its status title once known). */
  onHeading?: (heading: string) => void;
  /** Shown under the video in the inline variant (the docked player's stream stats). */
  footer?: ReactNode;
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
  phoneFullscreen: phoneFullscreenProp = true,
  variant = "inline",
  onPopOut,
  newTabHref,
  onNewTab,
  onVideo,
  onHeading,
  footer,
  className,
}: PlayerProps) {
  const popup = variant === "popup";
  const phoneFullscreen = phoneFullscreenProp && !popup;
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
  const [playback, setView] = useState<View>({ state: "loading" });
  // An engine with TVBus off answers a TVBus stream with a plain "not found", and native HLS
  // hides even that, so a failure of any kind asks whether TVBus is on.
  const tvbusOff = useTvbusOff(engine.id, isFailure(playback) ? network : null);
  const view: View = tvbusOff
    ? { state: "error", message: "TVBus is off on this engine.", code: null }
    : playback;
  const [attempt, setAttempt] = useState(0);
  /** This attempt hit a codec fallback on MSE and now tries the browser's native HLS once. */
  const [nativeRetry, setNativeRetry] = useState(false);
  /** The codec fallback that started the native retry, shown if that retry fails too. */
  const codecReasonRef = useRef<FallbackReason | null>(null);
  /** Video plays but hls.js dropped the audio track as unplayable. */
  const [silent, setSilent] = useState(false);
  /** The viewer chose to play this engine through the dashboard for this session. */
  const [proxyChosen, setProxyChosen] = useState(() => isProxyForced(engine.id));
  // Only the manifest moves: warm start and status polling always use the proxy.
  const source = chooseManifestSource({
    engine,
    network,
    selector,
    pageProtocol: window.location.protocol,
    forceProxy: proxyChosen,
  });
  const sourceUrl = source.url;
  const direct = source.kind === "direct";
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

    const src = sourceUrl;
    let played = false;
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

    /** A direct load failed with no status: find out why before showing advice. */
    const diagnose = (native: boolean) => {
      stop();
      setView({ state: "checking" });
      void diagnoseDirectFailure({
        start: () => startStream(engine.id, network, selector),
        managedHls: () => fetchEngineFeatures(engine.id).then((f) => f.managedHls === true),
        probe: () => probeReachable(engine.publicUrl ?? ""),
      }).then((diagnosis) => {
        if (!disposed) setView(diagnosedView(diagnosis, native));
      });
    };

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
    const onPlaying = () => {
      played = true;
      if (!cancelled) setView({ state: "playing" });
    };
    const onWaiting = () =>
      !cancelled &&
      setView((current) => (current.state === "playing" ? { state: "buffering" } : current));
    const onMediaError = () => {
      if (cancelled || hls) return; // hls.js reports its own media errors.
      // Native HLS reports a failed direct manifest as a media error too, with no status.
      if (direct && !played && !codecReasonRef.current) {
        diagnose(true);
        return;
      }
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
          const instance = new HlsClass({ ...manifestPolicy(direct), backBufferLength: 30 });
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
                direct,
              );
              if (failure.kind === "direct-blocked") {
                diagnose(false);
                return;
              }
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
  }, [
    engine.id,
    engine.publicUrl,
    network,
    selector,
    sourceUrl,
    direct,
    attempt,
    nativeRetry,
    finish,
  ]);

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
  const onHeadingRef = useRef(onHeading);
  onHeadingRef.current = onHeading;
  useEffect(() => onHeadingRef.current?.(heading), [heading]);
  const onVideoRef = useRef(onVideo);
  onVideoRef.current = onVideo;
  useEffect(() => {
    onVideoRef.current?.(videoRef.current);
    return () => onVideoRef.current?.(null);
  }, []);
  const loadingText =
    view.state === "loading"
      ? ((phase && !isTerminal(phase) ? PHASE_TEXT[phase] : null) ?? "Starting the stream")
      : view.state === "checking"
        ? `Checking the connection to ${engine.name}`
        : "Buffering";
  const playThroughProxy = () => {
    forceProxy(engine.id);
    setProxyChosen(true);
    setAttempt((n) => n + 1);
  };

  return (
    <section
      aria-label="Player"
      data-testid="player"
      data-variant={variant}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden bg-card text-card-foreground",
        popup
          ? // In the pop-up the video sets the size; a fallback stays compact and scrolls.
            view.state === "fallback" || view.state === "direct-blocked"
            ? "max-h-[min(20rem,calc(100dvh-12rem))]"
            : null
          : // Inline there is no card around it: the video fills the page's free area (from
            // `md`, where the main area has a bounded height), under one compact title line.
            phoneFullscreen
            ? "fixed inset-0 z-50 h-dvh bg-background sm:static sm:z-auto sm:h-auto sm:bg-transparent md:min-h-0 md:flex-1"
            : "min-h-0 flex-1 bg-transparent",
        className,
      )}
    >
      {/* The pop-up brings its own header. The video below keeps its place either way. */}
      {popup ? null : (
        <div className="flex min-w-0 shrink-0 items-center gap-2 px-3 py-1.5 sm:px-0 sm:pt-0">
          <h1
            className="min-w-0 truncate text-base font-semibold tracking-tight"
            title={heading}
            data-testid="watch-title"
          >
            {heading}
          </h1>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {engine.name}
          </span>
          {direct ? (
            <span
              data-testid="direct-video"
              title="Video comes straight from the engine's public URL"
              className="shrink-0 rounded border px-1.5 text-xs text-muted-foreground"
            >
              direct
            </span>
          ) : null}
          {onPopOut ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label="Pop out player"
              data-player-action="pop-out"
              title="Pop out: keep playing while you browse"
              onClick={onPopOut}
            >
              <PictureInPicture2 aria-hidden />
            </Button>
          ) : null}
          {newTabHref ? (
            <Button asChild size="icon" variant="ghost" title="Move to a new browser tab">
              <a
                href={newTabHref}
                target="_blank"
                rel="noopener"
                aria-label="Open in new tab"
                onClick={onNewTab}
              >
                <ExternalLink aria-hidden />
              </a>
            </Button>
          ) : null}
          {onClose ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              ref={closeRef}
              aria-label="Stop playback"
              title="Stop playing in this browser. The stream keeps running on the engine."
              onClick={onClose}
            >
              <CircleStop aria-hidden />
              Stop
            </Button>
          ) : null}
        </div>
      )}
      {/* Inline, the stage takes the free area and the frame inside it is the largest box of the
          video's ratio that fits (`player-fit`), so there are no black bars around the picture. It
          lines up with the title (centred in the phone's full-screen player). From `sm` the stage
          is the full width at the video's ratio, and from `md` it shrinks to the free height, so
          the stats strip always sits right under the video. */}
      <div
        className={cn(
          view.state === "fallback" || view.state === "direct-blocked"
            ? "hidden"
            : popup
              ? "relative min-h-0 bg-black aspect-[var(--player-ratio,16/9)]"
              : phoneFullscreen
                ? "player-stage flex min-h-0 flex-1 items-center justify-center sm:flex-none sm:aspect-[var(--player-ratio,16/9)] md:shrink md:items-start md:justify-start"
                : "player-stage flex min-h-0 shrink aspect-[var(--player-ratio,16/9)] items-start justify-start",
        )}
      >
        <div className={cn("relative", popup ? "size-full" : "player-fit bg-black")}>
          {/* biome-ignore lint/a11y/useMediaCaption: live streams carry no caption track */}
          <video
            ref={videoRef}
            // The browser's own spinner would sit on top of the start phase, so controls appear
            // once media plays.
            controls={view.state === "playing" || view.state === "buffering"}
            playsInline
            className="size-full object-contain"
          />
          {view.state === "loading" || view.state === "buffering" || view.state === "checking" ? (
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
                {tvbusOff ? <TvbusOff engine={engine} /> : view.message}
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
      </div>
      {footer && !popup ? footer : null}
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
      {source.kind === "proxy" && source.skipped === "mixed-content" ? (
        <p
          data-testid="direct-mixed-content"
          className="border-t px-3 py-2 text-xs text-muted-foreground"
        >
          Playing through the dashboard: this page is on https and {engine.name}'s public URL is on
          http, which browsers block. Put the engine behind https to use direct video.
        </p>
      ) : null}
      {source.kind === "proxy" && source.skipped === "viewer" ? (
        <div
          data-testid="proxy-chosen"
          className="flex min-w-0 flex-wrap items-center gap-2 border-t px-3 py-2 text-xs"
        >
          <span className="min-w-0 flex-1 text-muted-foreground">
            Playing through the dashboard for this session: {engine.name} is set to direct video.
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              clearProxyChoice(engine.id);
              setProxyChosen(false);
              setAttempt((n) => n + 1);
            }}
          >
            <RotateCcw aria-hidden />
            Try direct again
          </Button>
        </div>
      ) : null}
      {view.state === "direct-blocked" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <DirectBlocked
            engine={engine}
            cause={view.cause}
            onProxy={playThroughProxy}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        </div>
      ) : null}
      {view.state === "fallback" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {view.offerProxy ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2 border-b px-4 py-3 text-sm">
              <span className="min-w-0 flex-1 text-muted-foreground">
                Direct video from {engine.name} did not play. The dashboard can relay it instead.
              </span>
              <Button type="button" size="sm" onClick={playThroughProxy}>
                <Router aria-hidden />
                Play through the dashboard instead
              </Button>
            </div>
          ) : null}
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

/**
 * Shown when the browser could not load the manifest from the engine's public URL. `blocked`: the
 * engine answers this browser, so it refused this dashboard's origin (OUTPACE_MEDIA_CORS_ORIGINS)
 * or host name (OUTPACE_ALLOWED_HOSTS). `unreachable`: this browser cannot reach the address.
 */
function DirectBlocked({
  engine,
  cause,
  onProxy,
  onRetry,
}: {
  engine: Engine;
  cause: "blocked" | "unreachable";
  onProxy: () => void;
  onRetry: () => void;
}) {
  const origin = dashboardOrigin();
  const address = <span className="break-all font-mono text-xs">{engine.publicUrl}</span>;
  return (
    <div
      role="alert"
      data-testid="direct-blocked"
      data-cause={cause}
      className="flex min-w-0 flex-col gap-3 p-4"
    >
      {cause === "blocked" ? (
        <div className="min-w-0">
          <p className="font-medium">Direct video from {engine.name} was blocked</p>
          <p className="text-sm text-muted-foreground">
            This engine is set to direct video, so the browser loads its HLS from {address}. The
            engine answers, but refused this dashboard: add its origin to OUTPACE_MEDIA_CORS_ORIGINS
            on the engine and restart it. A public host name also needs OUTPACE_ALLOWED_HOSTS.
          </p>
        </div>
      ) : (
        <div className="min-w-0">
          <p className="font-medium">This browser cannot reach {engine.name}</p>
          <p className="text-sm text-muted-foreground">
            This engine is set to direct video, so the browser loads its HLS from {address}, and
            this browser cannot reach {engine.publicUrl}. Check that the address is right and
            reachable from this device (and that its certificate is trusted), or play through the
            dashboard, which can reach the engine.
          </p>
        </div>
      )}
      {cause === "blocked" ? (
        <input
          readOnly
          aria-label="Dashboard origin"
          value={origin}
          onFocus={(event) => event.currentTarget.select()}
          className="w-full min-w-0 rounded-md border bg-background px-3 py-2 font-mono text-xs"
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {cause === "blocked" ? <CopyButton text={origin} label="Copy origin" /> : null}
        <Button type="button" size="sm" onClick={onProxy}>
          <Router aria-hidden />
          Play through the dashboard instead
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          <RotateCcw aria-hidden />
          Try again
        </Button>
      </div>
    </div>
  );
}
