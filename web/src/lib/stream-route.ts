/**
 * Per-stream detail routes that newer engines added beside `/status` (`/peers`, `/pieces`,
 * `/log`), and how a bare 404 from one of them is read.
 */

import { EngineApiError, engineUrl, getEngineJson } from "@/lib/engine-api";

export type StreamRouteAnswer =
  | { state: "ok"; body: unknown }
  /** The engine predates the route. */
  | { state: "unsupported" }
  /** The stream stopped between the list poll and this one. */
  | { state: "ended" };

/**
 * GETs `/streams/{network}/{id}/{route}`. A 404 the proxy explains (a JSON error body) is an
 * error. A bare 404 is ambiguous: an engine without the route answers it, but so does a
 * supporting engine whose stream just stopped. These routes answer 200 whenever the status
 * route knows the stream, so the status route settles it: if it still knows the stream, the
 * route is missing; if it answers 404 too, the stream ended.
 */
export async function fetchStreamRoute(
  engineId: string,
  network: string,
  id: string,
  route: string,
  options: { signal?: AbortSignal; search?: string } = {},
): Promise<StreamRouteAnswer> {
  const { signal, search = "" } = options;
  try {
    const body = await getEngineJson(
      `${engineUrl(engineId, "streams", network, id, route)}${search}`,
      {
        signal,
      },
    );
    return { state: "ok", body };
  } catch (error) {
    if (!(error instanceof EngineApiError && error.status === 404 && error.code === null)) {
      throw error;
    }
  }
  const status = await getEngineJson(engineUrl(engineId, "streams", network, id, "status"), {
    signal,
    allowNotFound: true,
  });
  return status === null ? { state: "ended" } : { state: "unsupported" };
}

/** Polling delay after `failures` consecutive failed polls: doubles from `base`, up to `max`. */
export function backoffMs(base: number, failures: number, max = 30_000): number {
  if (failures <= 0) return base;
  return Math.min(max, base * 2 ** Math.min(failures, 10));
}
