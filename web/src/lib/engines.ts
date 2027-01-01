import { useQuery } from "@tanstack/react-query";

/** Engine ids are used in URLs and proxy paths: lowercase letters, digits and dashes. */
export const ENGINE_ID_PATTERN = /^[a-z0-9-]+$/;

export function isEngineId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 64 && ENGINE_ID_PATTERN.test(value);
}

/** One configured engine, as listed by the dashboard server's `GET /api/engines`. */
export interface Engine {
  id: string;
  name: string;
  /** Engine URL as viewers reach it, for Copy URL / Open in VLC. */
  publicUrl: string | null;
  /** More addresses viewers can pick, from `addresses` in the config file. */
  addresses: { name: string; url: string }[];
  /**
   * The browser loads this engine's video straight from `publicUrl` instead of through the
   * dashboard proxy (`direct_video` in the config file; it requires `public_url`).
   */
  directVideo: boolean;
  /** Whether the dashboard server reached the engine on its last check. */
  reachable: boolean;
  /** Engine version, when known (an unreachable engine has none). */
  version: string | null;
  /**
   * The dashboard server's own address towards this engine: the address the engine lists for
   * viewers that play through the dashboard. Null until known.
   */
  dashboardAddress: string | null;
}

export interface EngineList {
  engines: Engine[];
  /** Set when the config file is invalid; the server keeps the last good config. */
  configError: string | null;
}

export class EngineListError extends Error {}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function parseAddresses(value: unknown): Engine["addresses"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: { name?: unknown; url?: unknown } | null) => {
    const url = optionalString(entry?.url);
    return url ? [{ name: optionalString(entry?.name) ?? url, url }] : [];
  });
}

/**
 * Validates the `/api/engines` body. This is the single place to adapt when the server's shape
 * changes; unknown fields are ignored, and malformed entries and repeated ids are dropped.
 */
export function parseEngines(body: unknown): EngineList {
  if (
    typeof body !== "object" ||
    body === null ||
    !Array.isArray((body as { engines?: unknown }).engines)
  ) {
    throw new EngineListError("unexpected engine list response");
  }
  const raw = body as { engines: unknown[]; config_error?: unknown };
  const engines: Engine[] = [];
  const seen = new Set<string>();
  for (const entry of raw.engines) {
    if (typeof entry !== "object" || entry === null) continue;
    const item = entry as Record<string, unknown>;
    if (!isEngineId(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    engines.push({
      id: item.id,
      name: optionalString(item.name) ?? item.id,
      publicUrl: optionalString(item.public_url),
      addresses: parseAddresses(item.addresses),
      directVideo: item.direct_video === true && optionalString(item.public_url) !== null,
      reachable: item.reachable === true,
      version: optionalString(item.version),
      dashboardAddress: optionalString(item.dashboard_address),
    });
  }
  return { engines, configError: optionalString(raw.config_error) };
}

export async function fetchEngines(signal?: AbortSignal): Promise<EngineList> {
  const response = await fetch("/api/engines", {
    signal,
    headers: { Accept: "application/json" },
  });
  // A server without the engine API answers app routes with index.html, so check the type too.
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.includes("application/json")) {
    throw new EngineListError(`engine list unavailable (HTTP ${response.status})`);
  }
  return parseEngines(await response.json());
}

/** Configured engines and their reachability, refreshed every 10 seconds. */
export function useEngines() {
  return useQuery({
    queryKey: ["engines"],
    queryFn: ({ signal }) => fetchEngines(signal),
    refetchInterval: 10_000,
    retry: false,
  });
}
