import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  classifyError,
  EngineRequestError,
  enginePath,
  pollInterval,
  readBody,
} from "@/features/ops/api";

/**
 * The engine's cast routes (`OUTPACE_ENABLE_CAST=1`), reached through the dashboard proxy at
 * `/e/{engine}/cast/...`:
 *
 * - `GET /cast/targets[?refresh=1]`: renderers found by SSDP, cached by the engine for 60 s.
 * - `POST /cast/targets/{target}/play` with `{"network","id"}`: the engine starts the stream
 *   and hands the renderer its own `/cast/s/{token}.ts` URL, on the address that routes to the
 *   renderer or under `"base_url"` when the viewer picked one.
 * - `POST /cast/targets/{target}/stop` (204) and `GET /cast/targets/{target}/status`.
 *
 * With casting off the routes are not mounted, and an engine that predates casting has none:
 * both answer a bare 404, which `castError` reports as `unsupported`.
 */

export interface CastTarget {
  id: string;
  name: string;
  manufacturer: string | null;
  model: string | null;
  /** The renderer's address as the engine sees it. */
  address: string | null;
}

export interface CastTargets {
  targets: CastTarget[];
  /** Age of the engine's discovery cache when it answered. */
  ageSecs: number | null;
  /** Client time of the answer, to show when the renderers were found. */
  receivedAt: number;
}

export interface ActiveCast {
  network: string;
  id: string;
  /** The engine's own stream URL the renderer was told to play. */
  url: string | null;
  streamConnections: number | null;
}

export interface CastStatus {
  transportState: string | null;
  transportStatus: string | null;
  speed: string | null;
  cast: ActiveCast | null;
  /** The renderer has the stream URL open right now. */
  fetching: boolean;
}

export interface CastStarted {
  target: string;
  network: string;
  id: string;
  url: string | null;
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

function malformed(route: string): EngineRequestError {
  return new EngineRequestError("failed", 200, null, `Unexpected response from ${route}.`);
}

/** Validates `GET /cast/targets`. Entries without an id are dropped; repeated ids keep the first. */
export function parseTargets(body: unknown, receivedAt = Date.now()): CastTargets {
  const record = asRecord(body);
  if (!record || !Array.isArray(record.targets)) throw malformed("/cast/targets");
  const targets: CastTarget[] = [];
  const seen = new Set<string>();
  for (const entry of record.targets) {
    const item = asRecord(entry);
    const id = str(item?.id);
    if (!item || !id || seen.has(id)) continue;
    seen.add(id);
    targets.push({
      id,
      name: str(item.name) ?? id,
      manufacturer: str(item.manufacturer),
      model: str(item.model),
      address: str(item.address),
    });
  }
  return { targets, ageSecs: num(record.age_secs), receivedAt };
}

export function parseStatus(body: unknown): CastStatus {
  const record = asRecord(body);
  if (!record) throw malformed("/cast/targets/{target}/status");
  const cast = asRecord(record.cast);
  const network = str(cast?.network);
  const id = str(cast?.id);
  return {
    transportState: str(record.transport_state),
    transportStatus: str(record.transport_status),
    speed: str(record.speed),
    cast:
      cast && network && id
        ? { network, id, url: str(cast.url), streamConnections: num(cast.stream_connections) }
        : null,
    fetching: record.fetching === true,
  };
}

export function parseStarted(body: unknown): CastStarted {
  const record = asRecord(body);
  const target = str(record?.target);
  const network = str(record?.network);
  const id = str(record?.id);
  if (!record || !target || !network || !id) throw malformed("/cast/targets/{target}/play");
  return { target, network, id, url: str(record.url) };
}

/** Friendly text for the engine's cast error codes (`docs/native-api.md`, Casting). */
const CAST_ERROR_TEXT: Record<string, string> = {
  invalid_request: "The engine refused the request.",
  unknown_network:
    "This engine does not have that network on. TVBus needs tvbus.enabled and an engine restart.",
  invalid_id: "The engine cannot cast this stream id.",
  invalid_base_url: "The engine refused the address for the TV.",
  cross_origin: "The engine refused the request as cross-origin.",
  unknown_target: "The engine no longer knows this renderer. Refresh the list.",
  no_peers: "No peers were found for this stream.",
  stream_not_found: "The stream was not found.",
  loopback_bind:
    "The engine listens on a loopback address (OUTPACE_BIND), which renderers cannot reach.",
  unsupported_bind: "The engine's OUTPACE_BIND address cannot be handed to a renderer.",
  origin_hls_unsupported: "This stream is an origin HLS source, which casting does not relay.",
  stream_unavailable: "This stream cannot be played (protected or unresolvable).",
  renderer_unreachable: "The renderer did not answer.",
  renderer_invalid: "The renderer sent an answer the engine could not read.",
  renderer_http_error: "The renderer answered with an HTTP error.",
  renderer_fault: "The renderer refused the command.",
  network: "The engine could not resolve the stream on its provider network.",
  discovery_failed: "Renderer discovery failed on the engine.",
  capacity_exhausted: "The engine is at its cast or session limit.",
  renderer_timeout: "The renderer did not answer in time.",
  no_space: "The engine is out of storage space.",
};

/** Codes whose engine `message` carries the renderer's own detail, kept after the friendly text. */
const DETAILED_CODES = new Set(["renderer_fault", "renderer_http_error", "invalid_id"]);

/**
 * Turns a failed cast response into an `EngineRequestError`. Cast routes answer
 * `{"error":"<code>","message":"..."}`; the proxy's own errors use the `{"error":{"code"}}`
 * envelope and go through the shared classification, as does a bare 404 (casting off, or an
 * engine without the routes).
 */
export function castError(status: number, body: unknown): EngineRequestError {
  const record = asRecord(body);
  const code = typeof record?.error === "string" ? record.error : null;
  if (code) {
    const message = str(record?.message);
    const friendly = CAST_ERROR_TEXT[code];
    let text = friendly ?? message ?? `HTTP ${status}`;
    if (friendly && message && DETAILED_CODES.has(code)) text = `${friendly} ${message}`;
    return new EngineRequestError("failed", status, code, text);
  }
  return classifyError(status, body);
}

/**
 * Text for a failed play. A cold stream can take longer to start than the dashboard proxy waits
 * for a cast play (90 s). The engine runs the cast inside the request, so a dropped request may
 * stop it part way; the renderer's status shows whether anything began.
 */
export function playFailure(error: Error): string {
  if (error instanceof EngineRequestError && error.code === "engine_timeout") {
    return "The dashboard stopped waiting for the engine, which may have dropped the cast. Check the renderer's status and retry if nothing plays.";
  }
  return error.message;
}

export function targetPath(targetId: string, command: "play" | "stop" | "status"): string {
  return `/cast/targets/${encodeURIComponent(targetId)}/${command}`;
}

/** Requests one cast route through the proxy and returns its parsed body. */
export async function castRequest(
  engineId: string,
  route: string,
  init: { method?: "GET" | "POST"; json?: unknown; signal?: AbortSignal } = {},
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  // The engine reads a play body only as `application/json`.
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
  if (!response.ok) throw castError(response.status, body);
  return body;
}

// ---------------------------------------------------------------------------------------------
// Queries

export const castKeys = {
  targets: (engineId: string) => ["cast", engineId, "targets"] as const,
  status: (engineId: string, targetId: string) => ["cast", engineId, "status", targetId] as const,
};

/** The engine caches discovery for 60 s; asking sooner returns the same list. */
const TARGETS_STALE_MS = 60_000;

/**
 * Renderers on one engine. Not polled: a list request after the engine's cache expires starts a
 * new SSDP search, so the list refreshes on demand (Refresh) and when stale on focus.
 */
export function useCastTargets(engineId: string, enabled = true) {
  return useQuery({
    queryKey: castKeys.targets(engineId),
    queryFn: async ({ signal }) =>
      parseTargets(await castRequest(engineId, "/cast/targets", { signal })),
    enabled,
    staleTime: TARGETS_STALE_MS,
    retry: false,
  });
}

/** Searches the network again (`?refresh=1`) and replaces the cached list. */
export function useRefreshTargets(engineId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () =>
      parseTargets(await castRequest(engineId, "/cast/targets?refresh=1", { method: "GET" })),
    onSuccess: (data) => client.setQueryData(castKeys.targets(engineId), data),
  });
}

/** One renderer's transport state, polled while the page is visible (5 s, 15 s after errors). */
export function useCastStatus(engineId: string, targetId: string, enabled = true) {
  return useQuery({
    queryKey: castKeys.status(engineId, targetId),
    queryFn: async ({ signal }) =>
      parseStatus(await castRequest(engineId, targetPath(targetId, "status"), { signal })),
    enabled,
    refetchInterval: pollInterval,
    retry: false,
  });
}

export interface CastRequest {
  targetId: string;
  network: string;
  id: string;
  /** Where the renderer fetches the stream from; null or absent leaves it to the engine. */
  baseUrl?: string | null;
}

/** Tells a renderer to play a stream. */
export function useCastPlay(engineId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ targetId, network, id, baseUrl }: CastRequest) =>
      parseStarted(
        await castRequest(engineId, targetPath(targetId, "play"), {
          method: "POST",
          json: { network, id, ...(baseUrl ? { base_url: baseUrl } : {}) },
        }),
      ),
    onSettled: (_data, _error, request) =>
      client.invalidateQueries({ queryKey: castKeys.status(engineId, request.targetId) }),
  });
}

export function useCastStop(engineId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (targetId: string) => {
      await castRequest(engineId, targetPath(targetId, "stop"), { method: "POST" });
    },
    onSettled: (_data, _error, targetId) =>
      client.invalidateQueries({ queryKey: castKeys.status(engineId, targetId) }),
  });
}

/** Display tone for a UPnP AVTransport state. */
export function transportTone(state: string | null): "ok" | "info" | "warn" | "neutral" {
  switch (state) {
    case "PLAYING":
      return "ok";
    case "TRANSITIONING":
      return "info";
    case "PAUSED_PLAYBACK":
    case "PAUSED_RECORDING":
      return "warn";
    default:
      return "neutral";
  }
}

/** `PAUSED_PLAYBACK` to `paused playback`. */
export function transportLabel(state: string | null): string {
  return state ? state.toLowerCase().replaceAll("_", " ") : "unknown";
}
