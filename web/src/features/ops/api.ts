import { type Query, useQuery } from "@tanstack/react-query";

/**
 * Engine routes used by the Support sources, Origin HLS, Network and Engine pages. Every request
 * goes through the dashboard's proxy (`/e/{engine}/<native route>`), and every body is parsed
 * tolerantly here: unknown fields are ignored and missing ones become `null`, so older and newer
 * engines both render.
 */

/** Normal polling cadence, and the slower one after a failed request. */
export const POLL_MS = 5_000;
export const ERROR_POLL_MS = 15_000;

/** 5 s while healthy, 15 s after an error. Paused while the tab is hidden (query default). */
export function pollInterval(query: Pick<Query, "state">): number {
  return query.state.status === "error" ? ERROR_POLL_MS : POLL_MS;
}

export type EngineErrorKind =
  /** The engine answered 404 without a proxy error: the route predates this engine version. */
  | "unsupported"
  /** The dashboard could not reach the engine (proxy 502/504). */
  | "unreachable"
  /** Anything else: proxy refusals, engine errors, malformed bodies. */
  | "failed";

export class EngineRequestError extends Error {
  readonly kind: EngineErrorKind;
  readonly status: number;
  readonly code: string | null;
  /** The parsed response body, for errors that carry details (`errors`, `revision`). */
  readonly body: unknown;

  constructor(
    kind: EngineErrorKind,
    status: number,
    code: string | null,
    message: string,
    body: unknown = null,
  ) {
    super(message);
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** Reads the `{"error":{"code","message"}}` envelope used by the proxy and the engine. */
export function errorEnvelope(body: unknown): { code: string; message: string | null } | null {
  const error = asRecord(asRecord(body)?.error);
  const code = str(error?.code);
  return code ? { code, message: str(error?.message) } : null;
}

const ERROR_TEXT: Record<string, string> = {
  engine_unreachable: "The dashboard could not reach this engine.",
  engine_timeout: "The engine did not answer in time.",
  unknown_engine: "This engine is not in the dashboard's config file.",
  route_not_proxied: "The dashboard does not proxy this route.",
  cross_origin: "The request was refused as cross-origin.",
  not_found: "Not found on this engine.",
  body_not_empty: "The engine refused the request body.",
  request_timeout: "The engine timed out reading the request.",
  method_not_allowed: "The dashboard does not forward this request method for this route.",
  // Engine property writes and saves (engine design sections 4.3 to 4.5). The engine sends
  // only a code, never a message.
  invalid_json: "The engine could not read the request body as JSON.",
  invalid_request: "The engine refused the request as malformed.",
  unknown_property: "The engine does not know one of these properties.",
  validation_failed: "The engine refused the change: see the errors below.",
  revision_conflict: "The engine's properties changed since this page read them.",
  unsupported_media_type: "The engine refused the request's content type.",
  body_too_large: "The request body is too large.",
  host_guard_off: "The engine refuses browser writes while its Host check is off.",
  internal_error: "The engine failed while handling the request.",
  config_file_changed: "The config file changed on disk since the engine read it.",
  config_file_disabled: "The engine runs without a config file (--no-config), so it cannot save.",
  config_file_invalid:
    "The engine refused to save: its config file is not one it could start from.",
  config_write_failed: "The engine could not write its config file. The file is unchanged.",
  config_sync_failed:
    "The config file was written, but the engine could not confirm it reached the disk.",
  reload_in_progress: "The engine is reloading. Try again in a moment.",
};

/** Turns a non-2xx response into an error of the right kind. */
export function classifyError(status: number, body: unknown): EngineRequestError {
  const envelope = errorEnvelope(body);
  const code = envelope?.code ?? null;
  const text =
    (code && ERROR_TEXT[code]) ?? envelope?.message ?? `The engine answered HTTP ${status}.`;
  const gateway = status === 502 || status === 504;
  if (code === "engine_unreachable" || code === "engine_timeout" || (gateway && !envelope)) {
    return new EngineRequestError("unreachable", status, code, text, body);
  }
  // A proxy refusal carries an envelope; a missing route on an older engine does not.
  if (status === 404 && envelope === null) {
    return new EngineRequestError(
      "unsupported",
      status,
      null,
      "Not reported by this engine version.",
    );
  }
  return new EngineRequestError("failed", status, code, text, body);
}

/** Proxy path for an engine route. Engine ids are already URL-safe (`[a-z0-9-]`). */
export function enginePath(engineId: string, route: string): string {
  return `/e/${engineId}${route}`;
}

export async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("json")) return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Requests an engine route and returns its parsed body, or throws an `EngineRequestError`. */
export async function engineRequest(
  engineId: string,
  route: string,
  init: { method?: string; signal?: AbortSignal; json?: unknown } = {},
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  // Engine writes read a body only as `application/json` (else 415).
  if (init.json !== undefined) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(enginePath(engineId, route), {
      method: init.method ?? "GET",
      signal: init.signal,
      headers,
      body: init.json === undefined ? undefined : JSON.stringify(init.json),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new EngineRequestError("unreachable", 0, null, "The dashboard server is unreachable.");
  }
  const body = await readBody(response);
  if (!response.ok) throw classifyError(response.status, body);
  return body;
}

function malformed(route: string): EngineRequestError {
  return new EngineRequestError("failed", 200, null, `Unexpected response from ${route}.`);
}

// ---------------------------------------------------------------------------------------------
// Support sources

export type SupportState = "starting" | "running" | "retrying" | "stopped" | "error" | "unknown";

export interface SupportSource {
  name: string;
  epoch: number | null;
  state: SupportState;
  reason: string | null;
  attempts: number | null;
  /** Bytes the source has emitted (`downloaded`). */
  downloaded: number | null;
  retryMs: number | null;
  transitionPending: boolean;
}

const SUPPORT_STATES = new Set(["starting", "running", "retrying", "stopped", "error"]);

export function parseSupport(body: unknown): SupportSource[] {
  if (!Array.isArray(body)) throw malformed("/support");
  const sources: SupportSource[] = [];
  for (const entry of body) {
    const item = asRecord(entry);
    const name = str(item?.name);
    if (!item || !name) continue;
    const state =
      typeof item.state === "string" && SUPPORT_STATES.has(item.state) ? item.state : "unknown";
    sources.push({
      name,
      epoch: num(item.epoch),
      state: state as SupportState,
      reason: str(item.reason),
      attempts: num(item.attempts),
      downloaded: num(item.downloaded),
      retryMs: num(item.retry_ms),
      transitionPending: item.transition_pending === true,
    });
  }
  return sources;
}

/** Whether the primary action for a source is Start (otherwise Stop). */
export function supportCanStart(state: SupportState): boolean {
  return state === "stopped" || state === "error";
}

export function supportCommandPath(name: string, command: "start" | "stop"): string {
  return `/support/${encodeURIComponent(name)}/${command}`;
}

// ---------------------------------------------------------------------------------------------
// Origin HLS

export interface OriginHlsStatus {
  enabled: boolean;
  activeSessions: number | null;
}

export function parseOriginHlsStatus(body: unknown): OriginHlsStatus {
  const record = asRecord(body);
  if (!record) throw malformed("/origin-hls/status");
  return { enabled: record.enabled === true, activeSessions: num(record.active_sessions) };
}

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

/**
 * Extracts a relay token from what the viewer pasted: the bare token, a `stop_url` path such as
 * `/origin-hls/<token>`, or a full URL (including a playlist URL under the token). Returns null
 * when nothing token-shaped is found.
 */
export function parseOriginToken(input: string): string | null {
  const value = input.trim();
  // `status` is the relay's status route, never a token.
  if (!value || value === "status") return null;
  if (TOKEN_PATTERN.test(value)) return value;
  let path = value;
  try {
    path = new URL(value, "http://dash.invalid").pathname;
  } catch {
    return null;
  }
  const segments = path.split("/").filter(Boolean);
  const index = segments.indexOf("origin-hls");
  const token = index >= 0 ? segments[index + 1] : undefined;
  return token && token !== "status" && TOKEN_PATTERN.test(token) ? token : null;
}

// ---------------------------------------------------------------------------------------------
// Network policy and networks

export interface NetworkPolicy {
  mode: string | null;
  allowedPeerCount: number | null;
  proxy: {
    mode: string | null;
    path: string | null;
    udpTrackers: boolean | null;
    dht: boolean | null;
    inboundAdvertised: boolean | null;
  } | null;
}

export function parseNetworkPolicy(body: unknown): NetworkPolicy {
  const record = asRecord(body);
  if (!record) throw malformed("/network-policy");
  const proxy = asRecord(record.proxy);
  return {
    mode: str(record.mode),
    allowedPeerCount: num(record.allowed_peer_count),
    proxy: proxy
      ? {
          mode: str(proxy.mode),
          path: str(proxy.path),
          udpTrackers: bool(proxy.udp_trackers),
          dht: bool(proxy.dht),
          inboundAdvertised: bool(proxy.inbound_advertised),
        }
      : null,
  };
}

export function parseNetworks(body: unknown): string[] {
  const list = asRecord(body)?.networks;
  if (!Array.isArray(list)) throw malformed("/networks");
  return list.filter((item): item is string => typeof item === "string");
}

// ---------------------------------------------------------------------------------------------
// Engine summary (`GET /engine`)

export type FeatureFlags = Record<string, boolean>;

export interface InboundState {
  enabled: boolean;
  bound: string | null;
  accepting: boolean | null;
  advertised: boolean | null;
  acceptedTotal: number | null;
  reachable: boolean | null;
  observedIp: string | null;
  observedAgreeing: number | null;
  observedTotal: number | null;
  crossCheck: string | null;
}

export interface PortMappingState {
  enabled: boolean;
  state: string | null;
  backend: string | null;
  protocol: string | null;
  externalIp: string | null;
  externalPort: number | null;
  leaseSeconds: number | null;
  lastRefreshUnix: number | null;
  expiresUnix: number | null;
  lastError: string | null;
}

export interface DhtState {
  enabled: boolean;
  disabledReason: string | null;
  cachedNodes: number | null;
  bootstrap: string | null;
  lookupsStarted: number | null;
  lookupsInFlight: number | null;
  lastResponseUnix: number | null;
  lastSuccessUnix: number | null;
}

export interface NetworkState {
  mode: string | null;
  inbound: InboundState | null;
  portMapping: PortMappingState | null;
  dht: DhtState | null;
}

/** A flat, displayable configuration value. */
export type ConfigValue = string | number | boolean | null;

export interface EngineSummary {
  version: string | null;
  build: Record<string, ConfigValue> | null;
  uptimeSeconds: number | null;
  memory: Record<string, ConfigValue> | null;
  networks: string[] | null;
  sessions: {
    activeSessions: number | null;
    viewers: number | null;
    occupiedSessions: number | null;
    maxSessions: number | null;
  } | null;
  /** Flattened feature flags (`audio_normalization.hls`); null when not reported. */
  features: FeatureFlags | null;
  /** Listen addresses by role (`http`, `rtmp`, `srt`, `peer`, `resolver_relay`). */
  listen: Record<string, string | null> | null;
  /** The rest of the config summary, grouped by section and flattened to scalars. */
  config: Array<{ section: string; entries: Array<[string, ConfigValue]> }>;
  /** Live network state; null on engines whose summary has no `network` object. */
  network: NetworkState | null;
  /**
   * Origins the engine allows to read its media cross-origin (`OUTPACE_MEDIA_CORS_ORIGINS`), for
   * direct video; null on engines that do not report it.
   */
  mediaCorsOriginCount: number | null;
}

function scalars(value: unknown, prefix = ""): Array<[string, ConfigValue]> {
  const record = asRecord(value);
  if (!record) return [];
  const out: Array<[string, ConfigValue]> = [];
  for (const [key, item] of Object.entries(record)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (item === null || ["string", "number", "boolean"].includes(typeof item)) {
      out.push([name, item as ConfigValue]);
    } else if (asRecord(item)) {
      out.push(...scalars(item, name));
    }
  }
  return out;
}

function scalarRecord(value: unknown): Record<string, ConfigValue> | null {
  const entries = scalars(value);
  return asRecord(value) ? Object.fromEntries(entries) : null;
}

function parseFeatures(value: unknown): FeatureFlags | null {
  if (!asRecord(value)) return null;
  const flags: FeatureFlags = {};
  for (const [key, item] of scalars(value)) {
    if (typeof item === "boolean") flags[key] = item;
  }
  return flags;
}

function parseInbound(value: unknown): InboundState | null {
  const record = asRecord(value);
  if (!record) return null;
  return {
    enabled: record.enabled === true,
    bound: str(record.bound),
    accepting: bool(record.accepting),
    advertised: bool(record.advertised),
    acceptedTotal: num(record.accepted_total),
    reachable: bool(record.reachable),
    observedIp: str(record.observed_ip),
    observedAgreeing: num(record.observed_agreeing),
    observedTotal: num(record.observed_total),
    crossCheck: str(record.cross_check),
  };
}

function parsePortMapping(value: unknown): PortMappingState | null {
  const record = asRecord(value);
  if (!record) return null;
  return {
    enabled: record.enabled === true,
    state: str(record.state),
    backend: str(record.backend),
    protocol: str(record.protocol),
    externalIp: str(record.external_ip),
    externalPort: num(record.external_port),
    leaseSeconds: num(record.lease_seconds),
    lastRefreshUnix: num(record.last_refresh_unix),
    expiresUnix: num(record.expires_unix),
    lastError: str(record.last_error),
  };
}

function parseDht(value: unknown): DhtState | null {
  const record = asRecord(value);
  if (!record) return null;
  return {
    enabled: record.enabled === true,
    disabledReason: str(record.disabled_reason),
    cachedNodes: num(record.cached_nodes),
    bootstrap: str(record.bootstrap),
    lookupsStarted: num(record.lookups_started),
    lookupsInFlight: num(record.lookups_in_flight),
    lastResponseUnix: num(record.last_response_unix),
    lastSuccessUnix: num(record.last_success_unix),
  };
}

export function parseEngineSummary(body: unknown): EngineSummary {
  const record = asRecord(body);
  if (!record) throw malformed("/engine");
  const sessions = asRecord(record.sessions);
  const config = asRecord(record.config);
  const network = asRecord(record.network);
  const listenRecord = asRecord(config?.listen);
  const listen = listenRecord
    ? Object.fromEntries(Object.entries(listenRecord).map(([key, item]) => [key, str(item)]))
    : null;

  const groups = new Map<string, Array<[string, ConfigValue]>>();
  for (const [key, item] of Object.entries(config ?? {})) {
    if (key === "listen") continue;
    if (asRecord(item)) {
      groups.set(key, scalars(item));
    } else if (item === null || ["string", "number", "boolean"].includes(typeof item)) {
      const general = groups.get("general") ?? [];
      general.push([key, item as ConfigValue]);
      groups.set("general", general);
    }
  }

  return {
    version: str(record.version),
    build: scalarRecord(record.build),
    uptimeSeconds: num(record.uptime_seconds),
    memory: scalarRecord(record.memory),
    networks: Array.isArray(record.networks)
      ? record.networks.filter((item): item is string => typeof item === "string")
      : null,
    sessions: sessions
      ? {
          activeSessions: num(sessions.active_sessions),
          viewers: num(sessions.viewers),
          occupiedSessions: num(sessions.occupied_sessions),
          maxSessions: num(sessions.max_sessions),
        }
      : null,
    features: parseFeatures(record.features),
    listen,
    config: [...groups].map(([section, entries]) => ({ section, entries })),
    mediaCorsOriginCount: num(asRecord(config?.http)?.media_cors_origin_count),
    network: network
      ? {
          mode: str(network.mode),
          inbound: parseInbound(network.inbound),
          portMapping: parsePortMapping(network.port_mapping),
          dht: parseDht(network.dht),
        }
      : null,
  };
}

/**
 * Whether a feature is on: true or false when the engine reports it, null when it does not
 * (older engine, or summary unavailable). Callers treat null as "try the route".
 */
export function featureState(
  summary: EngineSummary | null | undefined,
  feature: string,
): boolean | null {
  const value = summary?.features?.[feature];
  return typeof value === "boolean" ? value : null;
}

// ---------------------------------------------------------------------------------------------
// Queries

export const opsKeys = {
  route: (engineId: string, route: string) => ["engine-route", engineId, route] as const,
};

/** How long the provider network list stays fresh: it changes only with the engine's config. */
const NETWORKS_STALE_MS = 10 * 60_000;

function useEngineRoute<T>(
  engineId: string,
  route: string,
  parse: (body: unknown) => T,
  options: { poll?: boolean | number; staleTime?: number; enabled?: boolean } = {},
) {
  return useQuery({
    queryKey: opsKeys.route(engineId, route),
    queryFn: async ({ signal }) => parse(await engineRequest(engineId, route, { signal })),
    refetchInterval:
      options.poll === false
        ? false
        : typeof options.poll === "number"
          ? options.poll
          : pollInterval,
    staleTime: options.staleTime,
    enabled: options.enabled,
    retry: false,
  });
}

/** `GET /engine`, shared by every page that gates on features. */
export function useEngineSummary(engineId: string) {
  return useEngineRoute(engineId, "/engine", parseEngineSummary);
}

/** How often the navigation rechecks feature flags: they change only when an engine restarts. */
const NAV_SUMMARY_POLL_MS = 60_000;

/**
 * `GET /engine` for the navigation, which gates sections on its feature flags. Shares the pages'
 * cache entry (open pages keep polling it at their own pace); idle until an engine is selected.
 */
export function useNavEngineSummary(engineId: string | null) {
  return useEngineRoute(engineId ?? "", "/engine", parseEngineSummary, {
    poll: NAV_SUMMARY_POLL_MS,
    enabled: engineId !== null,
  });
}

export function useSupportSources(engineId: string) {
  return useEngineRoute(engineId, "/support", parseSupport);
}

export function useOriginHlsStatus(engineId: string) {
  return useEngineRoute(engineId, "/origin-hls/status", parseOriginHlsStatus);
}

export function useNetworkPolicy(engineId: string) {
  return useEngineRoute(engineId, "/network-policy", parseNetworkPolicy);
}

export function useNetworks(engineId: string) {
  return useEngineRoute(engineId, "/networks", parseNetworks, {
    poll: false,
    staleTime: NETWORKS_STALE_MS,
  });
}

/**
 * `GET /networks` kept current: always asked again on mount and polled, so turning a network on
 * and restarting the engine shows up without a reload.
 */
export function useLiveNetworks(engineId: string, enabled: boolean) {
  return useEngineRoute(engineId, "/networks", parseNetworks, { enabled });
}

/** `GET /healthz` answers `ok` as plain text. */
export function useEngineHealth(engineId: string) {
  return useEngineRoute(engineId, "/healthz", (body) =>
    typeof body === "string" ? body.trim() : "ok",
  );
}
