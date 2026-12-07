/**
 * Engine routes the Play page uses, reached through the dashboard proxy at
 * `/e/{engine}/<native route>`: start a stream with no viewer, its status, the HLS manifest, the
 * engine summary's feature flags and stream search. Parsers ignore unknown fields and read a
 * missing or mistyped field as `null`.
 */
import { useQuery } from "@tanstack/react-query";

/** Encodes one path segment but keeps `:` readable, as the engine prints selectors. */
function segment(value: string): string {
  return encodeURIComponent(value).replace(/%3A/gi, ":");
}

/** `streams/{network}/{selector}{suffix}`, without a leading slash. */
export function streamPath(network: string, selector: string, suffix = ""): string {
  return `streams/${segment(network)}/${segment(selector)}${suffix}`;
}

/** The proxied route, for example `/e/home/streams/ace/cid:<id>.m3u8`. */
export function proxyUrl(engineId: string, path: string): string {
  return `/e/${encodeURIComponent(engineId)}/${path}`;
}

/** The engine's own URL for a path, from its public URL, or null without one. */
export function publicUrl(base: string | null, path: string): string | null {
  if (!base) return null;
  return `${base.replace(/\/+$/, "")}/${path}`;
}

/** A link that opens `url` in VLC on phones and desktops with the VLC URL handler. */
export function vlcLink(url: string): string {
  return `vlc://${url}`;
}

export interface EngineError {
  /** HTTP status, or null for a network failure. */
  status: number | null;
  code: string | null;
  message: string;
}

/**
 * Reads an error body: `{"error":{"code","message"}}` from the engine or the proxy, or plain text
 * (an `ih:` selector without a descriptor answers `422` with a text reason).
 */
export function parseErrorBody(status: number | null, text: string): EngineError {
  const trimmed = text.trim();
  try {
    const body = JSON.parse(trimmed) as { error?: unknown };
    const error = body.error;
    if (typeof error === "object" && error !== null) {
      const { code, message } = error as { code?: unknown; message?: unknown };
      return {
        status,
        code: typeof code === "string" ? code : null,
        message: typeof message === "string" && message ? message : `HTTP ${status}`,
      };
    }
    if (typeof error === "string") return { status, code: error, message: error };
  } catch {
    // Not JSON.
  }
  return {
    status,
    code: null,
    message: trimmed ? trimmed.slice(0, 300) : status ? `HTTP ${status}` : "network error",
  };
}

export type Phase = "resolving" | "connecting" | "buffering" | "playing" | "failed" | "ended";
const PHASES: Phase[] = ["resolving", "connecting", "buffering", "playing", "failed", "ended"];

export interface PlayStatus {
  phase: Phase | null;
  error: { code: string | null; message: string } | null;
  reason: string | null;
  stalled: boolean;
  peers: number | null;
  title: string | null;
  /** Live audio normalization state (`ready`, `failed`, ...), or null when off. */
  normalization: string | null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parsePlayStatus(body: unknown): PlayStatus {
  const raw = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const phase = PHASES.find((item) => item === raw.phase) ?? null;
  let error: PlayStatus["error"] = null;
  if (typeof raw.error === "object" && raw.error !== null) {
    const { code, message } = raw.error as { code?: unknown; message?: unknown };
    error = {
      code: typeof code === "string" ? code : null,
      message: typeof message === "string" ? message : "start failed",
    };
  }
  const metadata = (
    typeof raw.metadata === "object" && raw.metadata !== null ? raw.metadata : {}
  ) as Record<string, unknown>;
  const normalization = (
    typeof raw.normalization === "object" && raw.normalization !== null ? raw.normalization : {}
  ) as Record<string, unknown>;
  return {
    phase,
    error,
    reason: typeof raw.reason === "string" ? raw.reason : null,
    stalled: raw.stalled === true,
    peers: num(raw.peers),
    title: typeof metadata.title === "string" && metadata.title ? metadata.title : null,
    normalization: typeof normalization.state === "string" ? normalization.state : null,
  };
}

export type StartOutcome =
  | { kind: "started"; pending: boolean; status: PlayStatus }
  | { kind: "origin_hls" }
  | { kind: "error"; error: EngineError };

/** Reads the answer to `POST /streams/{network}/{selector}`. */
export function parseStartResponse(status: number, text: string): StartOutcome {
  if (status === 200 || status === 202) {
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Keep an empty status.
    }
    return { kind: "started", pending: status === 202, status: parsePlayStatus(body) };
  }
  const error = parseErrorBody(status, text);
  if (status === 409 && error.code === "origin_hls") return { kind: "origin_hls" };
  return { kind: "error", error };
}

/** Starts a stream with no viewer attached (warm it up). Held about 60 s by the engine. */
export async function startStream(
  engineId: string,
  network: string,
  selector: string,
  signal?: AbortSignal,
): Promise<StartOutcome> {
  try {
    const response = await fetch(proxyUrl(engineId, streamPath(network, selector)), {
      method: "POST",
      signal,
      headers: { Accept: "application/json" },
    });
    return parseStartResponse(response.status, await response.text());
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: "error", error: { status: null, code: null, message: "network error" } };
  }
}

const ENDED_REASONS: Record<string, string> = {
  idle: "Nobody joined within the warm-up time, so the engine stopped it.",
  stopped: "It was stopped.",
  source_ended: "The source stopped producing media.",
};

/** A readable sentence for an ended stream's `reason`, or the raw reason when unknown. */
export function endedReasonText(reason: string | null): string {
  if (!reason) return "";
  return ENDED_REASONS[reason] ?? `Reason: ${reason}.`;
}

/** The stream's status, or null when the engine has no session or record (404). */
export async function fetchPlayStatus(
  engineId: string,
  network: string,
  selector: string,
  signal?: AbortSignal,
): Promise<PlayStatus | null> {
  const response = await fetch(proxyUrl(engineId, streamPath(network, selector, "/status")), {
    signal,
    headers: { Accept: "application/json" },
  });
  if (response.status === 404) return null;
  const text = await response.text();
  if (!response.ok) {
    const error = parseErrorBody(response.status, text);
    throw new Error(error.message);
  }
  return parsePlayStatus(JSON.parse(text));
}

const TERMINAL: (Phase | null)[] = ["failed", "ended"];

export function isTerminal(phase: Phase | null): boolean {
  return TERMINAL.includes(phase);
}

export interface PlayStatusOptions {
  enabled: boolean;
  /**
   * Separates this poller's cache entry from others for the same stream. The player passes one
   * per playback attempt, so it never starts from another view's (or attempt's) stale answer.
   */
  scope?: string;
  /**
   * Keep polling through `failed` and `ended` while this returns true. The engine keeps a stopped
   * stream's record for about a minute, so a fresh attempt can see the previous run's end before
   * its own start shows up.
   */
  waitForStart?: () => boolean;
}

/**
 * Polls a stream's status while enabled: every 1.5 s while it starts, every 5 s once playing,
 * and not at all after it failed or ended (unless `waitForStart` says otherwise). The status
 * route never starts a stream.
 */
export function usePlayStatus(
  engineId: string,
  network: string,
  selector: string,
  { enabled, scope, waitForStart }: PlayStatusOptions,
) {
  return useQuery({
    queryKey: ["play", "status", engineId, network, selector, scope ?? "shared"],
    queryFn: ({ signal }) => fetchPlayStatus(engineId, network, selector, signal),
    enabled,
    retry: false,
    // A scoped entry belongs to one attempt; drop it as soon as that attempt is gone.
    gcTime: scope ? 0 : undefined,
    refetchInterval: (query) => {
      const phase = query.state.data?.phase ?? null;
      if (isTerminal(phase)) return waitForStart?.() ? 1_500 : false;
      return phase === "playing" ? 5_000 : 1_500;
    },
  });
}

export interface EngineFeatures {
  /** Whether search is on; null when the engine does not say. */
  search: boolean | null;
  /** Whether casting is on; null when the engine does not say (older engines). */
  cast: boolean | null;
  managedHls: boolean;
  /** Live audio normalization: AC3/MPEG audio becomes AAC, so browsers can play it. */
  audioNormalization: boolean;
}

export function parseEngineFeatures(body: unknown): EngineFeatures {
  const raw = (typeof body === "object" && body !== null ? body : {}) as { features?: unknown };
  const features = (
    typeof raw.features === "object" && raw.features !== null ? raw.features : {}
  ) as Record<string, unknown>;
  const audio = (
    typeof features.audio_normalization === "object" && features.audio_normalization !== null
      ? features.audio_normalization
      : {}
  ) as Record<string, unknown>;
  return {
    search: typeof features.search === "boolean" ? features.search : null,
    cast: typeof features.cast === "boolean" ? features.cast : null,
    managedHls: features.managed_hls === true,
    audioNormalization: audio.enabled === true,
  };
}

export async function fetchEngineFeatures(
  engineId: string,
  signal?: AbortSignal,
): Promise<EngineFeatures> {
  const response = await fetch(proxyUrl(engineId, "engine"), {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`engine summary unavailable (HTTP ${response.status})`);
  return parseEngineFeatures(await response.json());
}

/** An engine's feature flags from `GET /engine`; an engine that predates the route errors. */
export function useEngineFeatures(engineId: string | null) {
  return useQuery({
    queryKey: ["play", "engine-features", engineId],
    queryFn: ({ signal }) => fetchEngineFeatures(engineId ?? "", signal),
    enabled: engineId !== null,
    staleTime: 60_000,
    retry: false,
  });
}

export interface SearchItem {
  infohash: string;
  name: string;
  categories: string[];
  bitrate: number | null;
  status: number | null;
  availability: number | null;
  disabled: boolean;
}

export interface SearchGroup {
  name: string;
  items: SearchItem[];
}

export interface SearchPage {
  total: number;
  groups: SearchGroup[];
}

export class SearchError extends Error {
  readonly code: string | null;
  /** Seconds the engine asks to wait before searching again. */
  readonly retryAfter: number | null;

  constructor(message: string, code: string | null, retryAfter: number | null) {
    super(message);
    this.name = "SearchError";
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const SEARCH_MESSAGES: Record<string, string> = {
  search_invalid_query: "The search text is not valid.",
  search_rate_limited: "Search is cooling down after a burst or a failure.",
  search_busy: "Two searches are already running on this engine.",
  search_unavailable: "The search service is unavailable.",
  search_timeout: "The search service did not answer in time.",
  search_upstream_unavailable: "The search service could not be reached.",
  search_invalid_upstream_response: "The search service sent an invalid answer.",
  search_response_too_large: "The search answer was too large; try a narrower query.",
};

export function searchErrorMessage(code: string | null): string {
  return (code && SEARCH_MESSAGES[code]) || "Search failed.";
}

const HEX40 = /^[0-9a-fA-F]{40}$/;

export function parseSearchPage(body: unknown): SearchPage {
  const raw = (typeof body === "object" && body !== null ? body : {}) as { result?: unknown };
  const result = (typeof raw.result === "object" && raw.result !== null ? raw.result : {}) as {
    total?: unknown;
    results?: unknown;
  };
  const groups: SearchGroup[] = [];
  for (const entry of Array.isArray(result.results) ? result.results : []) {
    if (typeof entry !== "object" || entry === null) continue;
    const group = entry as { name?: unknown; items?: unknown };
    const items: SearchItem[] = [];
    for (const value of Array.isArray(group.items) ? group.items : []) {
      if (typeof value !== "object" || value === null) continue;
      const item = value as Record<string, unknown>;
      if (typeof item.infohash !== "string" || !HEX40.test(item.infohash)) continue;
      items.push({
        infohash: item.infohash.toLowerCase(),
        name: typeof item.name === "string" ? item.name : "",
        categories: Array.isArray(item.categories)
          ? item.categories.filter((c): c is string => typeof c === "string")
          : [],
        bitrate: num(item.bitrate),
        status: num(item.status),
        availability: num(item.availability),
        disabled: item.disabled === true,
      });
    }
    if (items.length === 0) continue;
    groups.push({ name: typeof group.name === "string" ? group.name : "", items });
  }
  return { total: num(result.total) ?? groups.length, groups };
}

export async function searchStreams(
  engineId: string,
  query: string,
  options: { page?: number; pageSize?: number; signal?: AbortSignal } = {},
): Promise<SearchPage> {
  const params = new URLSearchParams({
    query,
    page: String(options.page ?? 0),
    page_size: String(options.pageSize ?? 20),
  });
  let response: Response;
  try {
    response = await fetch(proxyUrl(engineId, `search?${params}`), {
      signal: options.signal,
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new SearchError("The engine could not be reached.", null, null);
  }
  const text = await response.text();
  if (response.ok) return parseSearchPage(JSON.parse(text));
  if (response.status === 404) {
    throw new SearchError("Search is not enabled on this engine.", "search_disabled", null);
  }
  const error = parseErrorBody(response.status, text);
  const retry = Number(response.headers.get("retry-after"));
  throw new SearchError(
    error.code?.startsWith("search_") ? searchErrorMessage(error.code) : error.message,
    error.code,
    Number.isFinite(retry) && retry > 0 ? retry : null,
  );
}
