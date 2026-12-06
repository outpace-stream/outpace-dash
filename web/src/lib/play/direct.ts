/**
 * Direct video: an engine configured with `direct_video = true` serves HLS to the browser from
 * its `public_url` instead of through the dashboard proxy. The engine must list the dashboard's
 * origin in `OUTPACE_MEDIA_CORS_ORIGINS`, because hls.js fetches with XHR. Control calls (warm
 * start, status) always go through the proxy; only the manifest and the media it names come from
 * the engine directly.
 */
import { proxyUrl, publicUrl, streamPath } from "@/lib/play/api";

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

/** Whether loading `url` from a page served with `pageProtocol` is blocked as mixed content. */
export function isMixedContent(pageProtocol: string, url: string): boolean {
  return pageProtocol === "https:" && /^http:\/\//i.test(url);
}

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
 * Whether a failed direct manifest load looks blocked: the browser hides a CORS refusal, an
 * unreachable host and a refused certificate alike behind status 0.
 */
export function isDirectBlocked(status: number | null | undefined): boolean {
  return status === 0 || status === null || status === undefined;
}

/** The dashboard's own origin, exactly as the engine must list it. */
export function dashboardOrigin(): string {
  return window.location.origin;
}
