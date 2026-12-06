/**
 * Direct video: an engine configured with `direct_video = true` serves HLS to the browser from
 * its `public_url` instead of through the dashboard proxy. The engine must list the dashboard's
 * origin in `OUTPACE_MEDIA_CORS_ORIGINS`, because hls.js fetches with XHR. Control calls (warm
 * start, status) always go through the proxy; only the manifest and the media it names come from
 * the engine directly.
 */
import { proxyUrl, publicUrl, type StartOutcome, streamPath } from "@/lib/play/api";
import { isMixedContent } from "@/lib/play/mixed";

export { isMixedContent };

/** The engine fields that decide where video comes from. */
export interface VideoEngine {
  id: string;
  publicUrl: string | null;
  directVideo: boolean;
}

export type ManifestSource =
  | { kind: "direct"; url: string }
  | {
      kind: "proxy";
      url: string;
      /**
       * Why direct video was skipped although the engine asks for it: the page is https and the
       * engine's public URL is http (browsers block that), or the viewer chose the proxy.
       */
      skipped: "mixed-content" | "viewer" | null;
    };

/** Where the player loads a stream's manifest from. */
export function chooseManifestSource(options: {
  engine: VideoEngine;
  network: string;
  selector: string;
  /** `window.location.protocol`. */
  pageProtocol: string;
  /** The viewer chose "Play through the dashboard" for this engine in this session. */
  forceProxy: boolean;
}): ManifestSource {
  const { engine, network, selector, pageProtocol, forceProxy } = options;
  const path = streamPath(network, selector, ".m3u8");
  const proxied = proxyUrl(engine.id, path);
  const direct = engine.directVideo ? publicUrl(engine.publicUrl, path) : null;
  if (!direct) return { kind: "proxy", url: proxied, skipped: null };
  if (isMixedContent(pageProtocol, direct)) {
    return { kind: "proxy", url: proxied, skipped: "mixed-content" };
  }
  if (forceProxy) return { kind: "proxy", url: proxied, skipped: "viewer" };
  return { kind: "direct", url: direct };
}

const SESSION_KEY = "outpace-dash:proxy-video";
/** Kept in memory too: session storage can be missing or throw. */
const proxiedEngines = new Set<string>();

function readSession(): string[] {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? "[]") as unknown;
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Whether the viewer chose to play this engine through the dashboard for this session. */
export function isProxyForced(engineId: string): boolean {
  return proxiedEngines.has(engineId) || readSession().includes(engineId);
}

/** Plays this engine through the dashboard proxy until the browser session ends. */
export function forceProxy(engineId: string): void {
  proxiedEngines.add(engineId);
  try {
    const ids = new Set(readSession());
    ids.add(engineId);
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify([...ids]));
  } catch {
    // Remembered for this page load only.
  }
}

/** Goes back to direct video for this engine ("Try direct again"). */
export function clearProxyChoice(engineId: string): void {
  proxiedEngines.delete(engineId);
  try {
    const ids = readSession().filter((id) => id !== engineId);
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(ids));
  } catch {
    // Nothing stored.
  }
}

/** Forgets every session choice; for tests. */
export function resetProxyChoices(): void {
  proxiedEngines.clear();
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Nothing stored.
  }
}

/**
 * Why a direct manifest load failed with no status. The browser hides a CORS refusal, an
 * unreachable host and a refused certificate alike behind status 0, so the player asks around:
 * - `error`: the dashboard cannot start the stream either (engine down, or the engine refused
 *   it), so the engine's own error is shown.
 * - `origin`: the stream is an external HLS origin the engine redirects to; that host, not the
 *   engine, refused the browser.
 * - `blocked`: the browser reaches the engine's public URL, so CORS or the engine's host guard
 *   refused the request.
 * - `unreachable`: this browser cannot reach the engine's public URL at all.
 */
export type DirectDiagnosis =
  | { kind: "error"; status: number | null; code: string | null; message: string }
  | { kind: "origin" }
  | { kind: "blocked" }
  | { kind: "unreachable" };

export interface DirectChecks {
  /** Starts the stream through the dashboard proxy (`POST`, joins a running session). */
  start: () => Promise<StartOutcome>;
  /** Whether the engine relays external origins itself (managed HLS). */
  managedHls: () => Promise<boolean>;
  /** Whether this browser gets any answer at all from the engine's public URL. */
  probe: () => Promise<boolean>;
}

/** Works out why a direct load failed; see {@link DirectDiagnosis}. */
export async function diagnoseDirectFailure(checks: DirectChecks): Promise<DirectDiagnosis> {
  // The probe does not depend on the start answer, so both run at once.
  const probe = checks.probe().catch(() => false);
  const start = await checks.start();
  if (start.kind === "error") return { kind: "error", ...start.error };
  // With managed HLS the engine relays the origin on its own route, so the engine is at fault.
  if (start.kind === "origin_hls" && !(await checks.managedHls().catch(() => false))) {
    return { kind: "origin" };
  }
  return (await probe) ? { kind: "blocked" } : { kind: "unreachable" };
}

/** How long the reachability probe waits for the engine before calling it unreachable. */
const PROBE_TIMEOUT_MS = 8_000;

/**
 * Whether this browser reaches `base` (the engine's public URL). A `no-cors` request resolves
 * with an opaque answer from any host that responds, whatever its CORS headers, and rejects only
 * when the host cannot be reached (or its certificate is refused). The engine's root is asked,
 * not the manifest, which can hold the request open while a stream starts.
 */
export async function probeReachable(base: string, timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(`${base.replace(/\/+$/, "")}/`, {
      mode: "no-cors",
      cache: "no-store",
      credentials: "omit",
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** The dashboard's own origin, exactly as the engine must list it. */
export function dashboardOrigin(): string {
  return window.location.origin;
}
