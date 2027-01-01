/**
 * Broadcasts on one engine, through the dashboard proxy (`/e/{engine}/broadcast...`): parsers for
 * the engine's JSON, client-side checks that mirror the engine's rules, ingest URL patterns, and
 * the calls that change a broadcast. Parsers are the single place to adapt when the engine's
 * shape changes; unknown fields are ignored.
 */
import { EngineApiError, engineUrl, getEngineJson } from "@/lib/engine-api";
import { type Peer, parsePeers } from "@/lib/peers";

export type BroadcastState = "ingesting" | "idle";
export type IngestKind = "http_put" | "rtmp" | "srt" | "pull";
export type CatalogState = "off" | "pending" | "registered" | "disabled";
export type SourceState =
  | "connecting"
  | "streaming"
  | "backoff"
  | "blocked"
  | "failed"
  | "stopping";

/** A pull source's status. The engine never reports its URL. */
export interface SourceStatus {
  state: SourceState | string;
  attempts: number;
  lastError: string | null;
  retryInMs: number | null;
}

export interface Broadcast {
  name: string;
  contentId: string;
  infohash: string;
  catalogContentId: string | null;
  keyName: string | null;
  state: BroadcastState | string;
  ingest: IngestKind | string | null;
  source: SourceStatus | null;
  catalog: CatalogState | string;
  /** Peers the engine serves this broadcast to; null from an engine that doesn't report it. */
  peers: number | null;
  /** Milliseconds since the active producer attached; null when idle or not reported. */
  ingestingMs: number | null;
  /** Media bytes received from producers since the broadcast loaded; null when not reported. */
  ingested: number | null;
  /** Media bytes served to peers since the broadcast loaded; null when not reported. */
  uploaded: number | null;
  /** Bytes per second; null on the engine's first (baseline) read or when not reported. */
  ingestRate: number | null;
  uploadRate: number | null;
}

/** What the Broadcasts page knows about an engine before listing. */
export type BroadcastsAvailability =
  | { kind: "ok"; broadcasts: Broadcast[] }
  /** `404 broadcasts_disabled`: the engine runs with broadcasting off. */
  | { kind: "disabled" }
  /** A bare 404 or another code: an engine too old to list broadcasts. */
  | { kind: "unsupported" };

/** The parts of `GET /engine` this page uses. */
export interface BroadcastEngineInfo {
  broadcasts: boolean | null;
  catalogRegister: boolean | null;
  srt: boolean | null;
  listen: { http: string | null; rtmp: string | null; srt: string | null };
}

export class BroadcastParseError extends Error {}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function parseSource(value: unknown): SourceStatus | null {
  const item = record(value);
  if (!item) return null;
  return {
    state: str(item.state) ?? "unknown",
    attempts: num(item.attempts) ?? 0,
    lastError: str(item.last_error),
    retryInMs: num(item.retry_in_ms),
  };
}

/** Validates a `GET /broadcasts` body; malformed entries are dropped. */
export function parseBroadcasts(body: unknown): Broadcast[] {
  const list = record(body)?.broadcasts;
  if (!Array.isArray(list)) throw new BroadcastParseError("unexpected broadcast list response");
  const broadcasts: Broadcast[] = [];
  for (const entry of list) {
    const item = record(entry);
    const name = str(item?.name);
    if (!item || !name) continue;
    broadcasts.push({
      name,
      contentId: str(item.content_id) ?? "",
      infohash: str(item.infohash) ?? "",
      catalogContentId: str(item.catalog_content_id),
      keyName: str(item.key_name),
      state: str(item.state) ?? "idle",
      ingest: str(item.ingest),
      source: parseSource(item.source),
      catalog: str(item.catalog) ?? "off",
      peers: num(item.peers),
      ingestingMs: num(item.ingesting_ms),
      ingested: num(item.ingested),
      uploaded: num(item.uploaded),
      ingestRate: num(item.ingest_rate),
      uploadRate: num(item.upload_rate),
    });
  }
  return broadcasts;
}

export function parseEngineInfo(body: unknown): BroadcastEngineInfo {
  const root = record(body);
  const features = record(root?.features);
  const listen = record(record(root?.config)?.listen);
  return {
    broadcasts: bool(features?.broadcasts),
    catalogRegister: bool(features?.broadcast_catalog_register),
    srt: bool(features?.srt),
    listen: { http: str(listen?.http), rtmp: str(listen?.rtmp), srt: str(listen?.srt) },
  };
}

/** Broadcast names: 1 to 64 ASCII letters, digits, `.`, `_` or `-`, but not `.` or `..`. */
const NAME_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/** Why a name is invalid, or null when the engine would accept it. */
export function broadcastNameProblem(name: string): string | null {
  if (name.length === 0) return "Enter a name.";
  if (name.length > 64) return "Use at most 64 characters.";
  if (!NAME_PATTERN.test(name))
    return "Use only ASCII letters, digits, dots, underscores and dashes.";
  if (name === "." || name === "..") return "The name can't be . or ..";
  return null;
}

export interface SourceForm {
  url: string;
  connectTimeoutSecs?: string;
  readTimeoutSecs?: string;
  reconnectInitialSecs?: string;
  reconnectMaxSecs?: string;
}

export interface SourceConfig {
  url: string;
  connect_timeout_secs?: number;
  read_timeout_secs?: number;
  reconnect_initial_secs?: number;
  reconnect_max_secs?: number;
}

const TIMINGS = [
  { field: "connectTimeoutSecs", key: "connect_timeout_secs", label: "Connect timeout", max: 60 },
  { field: "readTimeoutSecs", key: "read_timeout_secs", label: "Read timeout", max: 300 },
  {
    field: "reconnectInitialSecs",
    key: "reconnect_initial_secs",
    label: "First retry delay",
    max: 300,
  },
  { field: "reconnectMaxSecs", key: "reconnect_max_secs", label: "Longest retry delay", max: 300 },
] as const;

/** Engine defaults, shown as placeholders. */
export const SOURCE_DEFAULTS = {
  connectTimeoutSecs: 5,
  readTimeoutSecs: 15,
  reconnectInitialSecs: 1,
  reconnectMaxSecs: 30,
} as const;

export const SOURCE_TIMINGS = TIMINGS;

/**
 * Checks a pull source form against the engine's rules and builds the request body. Only the
 * fields the viewer filled are sent: the engine rejects unknown fields and fills defaults itself.
 */
export function buildSourceConfig(
  form: SourceForm,
): { config: SourceConfig; error: null } | { config: null; error: string } {
  const raw = form.url.trim();
  if (!raw) return { config: null, error: "Enter the source URL." };
  if (new TextEncoder().encode(raw).length > 8192) {
    return { config: null, error: "The URL is longer than 8192 bytes." };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { config: null, error: "Enter a full http:// or https:// URL." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { config: null, error: "Only http:// and https:// sources are supported." };
  }
  // `URL` drops an empty userinfo, so look at the raw authority too.
  const authority = raw.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0] ?? "";
  if (url.username || url.password || authority.includes("@")) {
    return { config: null, error: "Credentials in the URL are not allowed." };
  }
  if (raw.includes("#")) return { config: null, error: "Remove the #fragment from the URL." };
  if (url.port === "0") return { config: null, error: "Port 0 is not allowed." };

  const config: SourceConfig = { url: raw };
  for (const timing of TIMINGS) {
    const text = (form[timing.field] ?? "").trim();
    if (!text) continue;
    if (!/^\d+$/.test(text)) {
      return { config: null, error: `${timing.label} must be a whole number of seconds.` };
    }
    const value = Number(text);
    if (value < 1 || value > timing.max) {
      return {
        config: null,
        error: `${timing.label} must be between 1 and ${timing.max} seconds.`,
      };
    }
    config[timing.key] = value;
  }
  const initial = config.reconnect_initial_secs ?? SOURCE_DEFAULTS.reconnectInitialSecs;
  const max = config.reconnect_max_secs ?? SOURCE_DEFAULTS.reconnectMaxSecs;
  if (initial > max) {
    return {
      config: null,
      error: "The first retry delay can't be longer than the longest retry delay.",
    };
  }
  return { config, error: null };
}

/** Splits `host:port` or `[v6]:port`. */
export function splitHostPort(address: string): { host: string; port: string } | null {
  const v6 = /^\[([^\]]+)\]:(\d+)$/.exec(address);
  if (v6) return { host: v6[1] as string, port: v6[2] as string };
  const v4 = /^([^:]+):(\d+)$/.exec(address);
  if (v4) return { host: v4[1] as string, port: v4[2] as string };
  return null;
}

function isWildcard(host: string): boolean {
  return host === "0.0.0.0" || host === "::";
}

function isLoopback(host: string): boolean {
  return host === "::1" || host === "localhost" || host.startsWith("127.");
}

function bracket(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/** Hostname of the engine's public URL, as written there (IPv6 keeps its brackets). */
function publicHost(publicUrl: string | null): string | null {
  if (!publicUrl) return null;
  try {
    return new URL(publicUrl).hostname || null;
  } catch {
    return null;
  }
}

export interface IngestEndpoint {
  /** `host:port` as a publisher would type it (host may be a placeholder). */
  hostPort: string;
  /** The listener only accepts connections from the engine machine itself. */
  loopbackOnly: boolean;
  /** The host is a placeholder because no reachable host is known. */
  hostUnknown: boolean;
}

/**
 * Where a publisher reaches a listener: the engine's public host with the listener's port. A
 * wildcard bind is never shown as a host; without a public URL a placeholder stands in.
 */
export function ingestEndpoint(listen: string, publicUrl: string | null): IngestEndpoint | null {
  const parts = splitHostPort(listen);
  if (!parts) return null;
  const loopbackOnly = isLoopback(parts.host);
  const known = publicHost(publicUrl);
  let host: string;
  let hostUnknown = false;
  if (loopbackOnly) {
    host = parts.host === "localhost" ? "127.0.0.1" : bracket(parts.host);
  } else if (known) {
    host = known;
  } else if (!isWildcard(parts.host)) {
    host = bracket(parts.host);
  } else {
    host = "<engine-host>";
    hostUnknown = true;
  }
  return { hostPort: `${host}:${parts.port}`, loopbackOnly, hostUnknown };
}

export const RTMP_DEFAULT_LISTEN = "127.0.0.1:1935";

/** Whether a listen address only accepts connections from the engine's own machine. */
export function isLoopbackListen(listen: string | null): boolean {
  const parts = listen ? splitHostPort(listen) : null;
  return parts !== null && isLoopback(parts.host);
}

export function rtmpServerUrl(endpoint: IngestEndpoint): string {
  return `rtmp://${endpoint.hostPort}/live`;
}

export function rtmpUrl(endpoint: IngestEndpoint, name: string): string {
  return `${rtmpServerUrl(endpoint)}/${name}`;
}

/** SRT caller URL; the passphrase stays a placeholder and is never filled in by the dashboard. */
export function srtUrl(endpoint: IngestEndpoint, name: string): string {
  return `srt://${endpoint.hostPort}?mode=caller&streamid=${name}&passphrase=<passphrase>&pkt_size=1316`;
}

/** Raw HTTP ingest: the engine's own URL (its public URL when configured). */
export function httpIngestUrl(
  publicUrl: string | null,
  httpListen: string | null,
  name: string,
): string {
  const base = publicUrl
    ? publicUrl.replace(/\/+$/, "")
    : `http://${httpListen ? (ingestEndpoint(httpListen, null)?.hostPort ?? httpListen) : "<engine-host>:6878"}`;
  return `${base}/broadcast/${name}`;
}

/**
 * The command that publishes to `url`. The address can be one somebody else saved in the
 * dashboard, so every character a shell could act on is percent-encoded, which means the same in
 * a URL. That holds in any shell, unlike quoting: Windows' `cmd` does not know single quotes.
 * What is left to quote (IPv6 brackets, the host placeholder) is safe in double quotes.
 */
export function curlPutCommand(url: string): string {
  // `%` too, or `cmd` would expand `%NAME%`: valid escapes are decoded first, then all redone.
  const plain = url.replace(/(?:%[0-9a-f]{2})+/gi, (escapes) => {
    try {
      return decodeURIComponent(escapes);
    } catch {
      return escapes;
    }
  });
  const encoded = plain.replace(/[^\w.:/[\]<>-]/gu, (char) =>
    /[!'()*~]/.test(char)
      ? `%${char.charCodeAt(0).toString(16).toUpperCase()}`
      : encodeURIComponent(char),
  );
  return `curl -T - ${/[[\]<>]/.test(encoded) ? `"${encoded}"` : encoded}`;
}

export interface KeyNameStatus {
  name: string;
  keyName: string;
  routeId: string | null;
  publishing: boolean;
  seq: number | null;
  publishedAt: number | null;
  acknowledged: number | null;
  error: string | null;
}

export function parseKeyName(body: unknown): KeyNameStatus {
  const item = record(body);
  const keyName = str(item?.key_name);
  if (!item || !keyName) throw new BroadcastParseError("unexpected key name response");
  return {
    name: str(item.name) ?? "",
    keyName,
    routeId: str(item.route_id),
    publishing: item.publishing === true,
    seq: num(item.seq),
    publishedAt: num(item.published_at),
    acknowledged: num(item.acknowledged),
    error: str(item.error),
  };
}

async function errorFrom(response: Response): Promise<EngineApiError> {
  let code: string | null = null;
  let message = `HTTP ${response.status}`;
  try {
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      const body = (await response.json()) as { error?: { code?: unknown; message?: unknown } };
      if (typeof body.error?.code === "string") code = body.error.code;
      if (typeof body.error?.message === "string") message = body.error.message;
    }
  } catch {
    // Keep the status line.
  }
  return new EngineApiError(message, response.status, code);
}

async function send(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new EngineApiError("network error", null);
  }
  if (!response.ok) throw await errorFrom(response);
  return response;
}

/** Lists an engine's broadcasts, telling a disabled feature apart from an engine without it. */
export async function fetchBroadcasts(
  engineId: string,
  signal?: AbortSignal,
): Promise<BroadcastsAvailability> {
  try {
    const body = await getEngineJson(engineUrl(engineId, "broadcasts"), { signal });
    return { kind: "ok", broadcasts: parseBroadcasts(body) };
  } catch (error) {
    if (error instanceof EngineApiError && error.status === 404) {
      // The proxy answers its own 404 codes (an unknown engine); those are real errors.
      if (error.code === "broadcasts_disabled") return { kind: "disabled" };
      if (error.code === null) return { kind: "unsupported" };
    }
    throw error;
  }
}

/** `GET /engine`, or null for an engine too old to have it (1.5.1 and earlier). */
export async function fetchEngineInfo(
  engineId: string,
  signal?: AbortSignal,
): Promise<BroadcastEngineInfo | null> {
  const body = await getEngineJson(engineUrl(engineId, "engine"), { signal, allowNotFound: true });
  return body === null ? null : parseEngineInfo(body);
}

export type BroadcastPeersAnswer =
  | { kind: "ok"; peers: Peer[] }
  /** A bare 404: an engine too old to list a broadcast's peers. */
  | { kind: "unsupported" }
  /** `404 broadcast_not_found`: the broadcast was deleted meanwhile. */
  | { kind: "gone" };

/**
 * `GET /broadcast/{name}/peers`: the peers the engine serves a broadcast to. Served peers carry
 * upload figures only, and an IPv4 address only (never a port), none in private peer mode.
 */
export async function fetchBroadcastPeers(
  engineId: string,
  name: string,
  signal?: AbortSignal,
): Promise<BroadcastPeersAnswer> {
  try {
    const body = await getEngineJson(engineUrl(engineId, "broadcast", name, "peers"), { signal });
    return { kind: "ok", peers: parsePeers(body) };
  } catch (error) {
    if (error instanceof EngineApiError && error.status === 404) {
      if (error.code === "broadcast_not_found") return { kind: "gone" };
      if (error.code === null) return { kind: "unsupported" };
    }
    throw error;
  }
}

export interface CreatedBroadcast {
  name: string;
  contentId: string;
}

/**
 * Creates a broadcast identity without media: a raw `PUT` with an empty body mints (or resumes)
 * the identity and ends at once, leaving the broadcast idle. It is not side-effect free: like any
 * producer, it starts the broadcast announcing on trackers (infohash and content id, kept until
 * the broadcast is deleted or the engine restarts), publishing its key name in the DHT when key
 * names are enabled, and catalog registration when `OUTPACE_BROADCAST_CATALOG_REGISTER=1` or the
 * name's profile sets `register: true`.
 */
export async function createBroadcast(engineId: string, name: string): Promise<CreatedBroadcast> {
  const response = await send(engineUrl(engineId, "broadcast", name), {
    method: "PUT",
    headers: { "Content-Type": "video/mp2t" },
    body: new Uint8Array(0),
  });
  const body = record(await response.json().catch(() => null));
  return { name, contentId: str(body?.content_id) ?? "" };
}

export async function setSource(engineId: string, name: string, config: SourceConfig) {
  await send(engineUrl(engineId, "broadcast", name, "source"), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
}

/** Detaches the pull source; the identity stays. Idempotent on the engine. */
export async function stopSource(engineId: string, name: string) {
  await send(engineUrl(engineId, "broadcast", name, "source"), { method: "DELETE" });
}

/**
 * The old source was detached but the new one could not be attached: the broadcast now has no
 * pull source. `cause` is the failure of the second attach.
 */
export class SourceDetachedError extends Error {
  readonly cause: unknown;

  constructor(cause: unknown) {
    super("the old source was stopped; the new one wasn't attached");
    this.name = "SourceDetachedError";
    this.cause = cause;
  }
}

/**
 * Replaces a pull source. The new config is tried first: an identical config is accepted as is.
 * Only when the engine refuses a different one (`409 source_conflict`) is the old source
 * detached and the new one attached. If that second attach fails, a `SourceDetachedError`
 * reports that the broadcast is left without a source.
 */
export async function replaceSource(engineId: string, name: string, config: SourceConfig) {
  try {
    await setSource(engineId, name, config);
    return;
  } catch (error) {
    if (!(error instanceof EngineApiError && error.code === "source_conflict")) throw error;
  }
  await stopSource(engineId, name);
  try {
    await setSource(engineId, name, config);
  } catch (error) {
    throw new SourceDetachedError(error);
  }
}

export interface RegisterResult {
  catalogContentId: string | null;
}

export async function registerBroadcast(engineId: string, name: string): Promise<RegisterResult> {
  const response = await send(engineUrl(engineId, "broadcast", name, "register"), {
    method: "POST",
  });
  const body = record(await response.json().catch(() => null));
  return { catalogContentId: str(body?.catalog_content_id) };
}

export async function fetchKeyName(engineId: string, name: string): Promise<KeyNameStatus> {
  const body = await getEngineJson(engineUrl(engineId, "broadcast", name, "key-name"));
  return parseKeyName(body);
}

/** Permanently deletes the broadcast and its identity. Unknown names succeed on the engine. */
export async function deleteBroadcast(engineId: string, name: string) {
  await send(engineUrl(engineId, "broadcast", name), { method: "DELETE" });
}

const ERROR_TEXT: Record<string, string> = {
  invalid_name: "The engine rejected the name.",
  broadcasts_disabled: "Broadcasting is turned off on this engine.",
  broadcast_not_found: "This broadcast no longer exists.",
  producer_conflict: "Another producer is feeding this broadcast right now.",
  source_conflict:
    "A different pull source is attached. Stop it first, or use Replace, which does that for you.",
  broadcast_options_conflict:
    "The engine's broadcast profile for this name doesn't match the saved identity.",
  broadcast_stopping: "This broadcast is being deleted. Try again in a moment.",
  key_label_in_use: "Another broadcast already uses this key name label.",
  invalid_source_config: "The engine rejected the source settings.",
  invalid_source_url: "The engine rejected the source URL.",
  source_address_blocked:
    "The source is on a private or loopback address, which the engine refuses unless OUTPACE_ALLOW_NON_GLOBAL_BROADCAST_SOURCE=1 is set.",
  source_not_found: "No pull source is attached.",
  catalog_disabled_in_private_mode:
    "Catalog registration is unavailable while the engine runs in private peer mode.",
  cross_origin: "The engine refused a cross-site request.",
  key_name_not_configured:
    "This broadcast has no key name. Enable it with key_name or key_label in the engine's OUTPACE_BROADCAST_OPTIONS profile for this name.",
  broadcast_service_stopping: "The engine is shutting down.",
  broadcast_cleanup_timeout: "The engine timed out cleaning up. Try again.",
  broadcast_persistence_failed: "The engine couldn't save the broadcast.",
  broadcast_state_invalid:
    "The engine found this broadcast's saved state invalid. Check the engine log; deleting and recreating it gives a new identity.",
  piece_index_exhausted:
    "This broadcast has used every piece number it can sign. Delete and recreate it to continue.",
  source_request_too_large: "The source settings are too large for the engine.",
  source_content_type_required: "The engine expected the source settings as JSON.",
  engine_unreachable: "The engine can't be reached.",
};

/** A readable sentence for an engine or proxy failure. */
export function describeError(error: unknown): string {
  if (error instanceof SourceDetachedError) {
    return `The old source was stopped; the new one wasn't attached: ${describeError(error.cause)}`;
  }
  if (error instanceof EngineApiError) {
    const known = error.code ? ERROR_TEXT[error.code] : undefined;
    if (known) return known;
    if (error.status === null) return "The dashboard server can't be reached.";
    return error.code ? `${error.message} (${error.code})` : error.message;
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

/** Short label for an ingest kind. */
export function ingestLabel(kind: string | null): string {
  switch (kind) {
    case "http_put":
      return "HTTP PUT";
    case "rtmp":
      return "RTMP";
    case "srt":
      return "SRT";
    case "pull":
      return "Pull";
    case null:
      return "None";
    default:
      return kind;
  }
}
