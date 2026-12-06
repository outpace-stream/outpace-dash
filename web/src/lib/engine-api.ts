/**
 * Calls to engines through the dashboard server's proxy: the browser reaches an engine's native
 * route `/streams/...` at `/e/{engine_id}/streams/...`.
 */

/** An engine request failed: the proxy or engine answered an error, or the network failed. */
export class EngineApiError extends Error {
  readonly status: number | null;
  /** Stable code from a `{"error":{"code","message"}}` body, when the answer carried one. */
  readonly code: string | null;

  constructor(message: string, status: number | null, code: string | null = null) {
    super(message);
    this.name = "EngineApiError";
    this.status = status;
    this.code = code;
  }
}

/**
 * Builds `/e/{engine}/{segments...}`. Every segment is percent-encoded, so a stream id such as a
 * key id with `/` or `~` reaches the engine as one segment.
 */
export function engineUrl(engineId: string, ...segments: string[]): string {
  return `/e/${encodeURIComponent(engineId)}/${segments.map(encodeURIComponent).join("/")}`;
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
    } else {
      const text = (await response.text()).trim();
      if (text) message = text.slice(0, 200);
    }
  } catch {
    // Keep the status line.
  }
  return new EngineApiError(message, response.status, code);
}

/**
 * GETs one engine route and returns its JSON body. `null` for a 404 when `allowNotFound` is
 * set (a stream that ended between two polls, or an older engine without the route).
 */
export async function getEngineJson(
  url: string,
  options: { signal?: AbortSignal; allowNotFound?: boolean } = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      signal: options.signal,
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new EngineApiError("network error", null);
  }
  if (response.status === 404 && options.allowNotFound) return null;
  if (!response.ok) throw await errorFrom(response);
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("application/json")) {
    throw new EngineApiError(`unexpected response (HTTP ${response.status})`, response.status);
  }
  return response.json();
}

/**
 * Force-stops a stream (`DELETE /streams/{network}/{id}`). A 404 means it already stopped,
 * which is what the viewer wanted, so it counts as success.
 */
export async function killStream(engineId: string, network: string, id: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch(engineUrl(engineId, "streams", network, id), { method: "DELETE" });
  } catch {
    throw new EngineApiError("network error", null);
  }
  if (response.ok || response.status === 404) return;
  throw await errorFrom(response);
}
