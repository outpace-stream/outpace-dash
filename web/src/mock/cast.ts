/**
 * Synthetic cast routes behind the proxy (`/e/{engine}/cast/...`) for development, screenshots
 * and tests. Never bundled into the app.
 *
 * - `home` (and any other reachable id but `nas`): casting on, three made-up renderers on
 *   documentation-range addresses; the first one is already playing a stream. Play and stop
 *   change the state, per process.
 * - `nas`: casting off. Its `GET /engine` summary says so and the routes answer a bare 404, as
 *   an engine without `OUTPACE_ENABLE_CAST` does.
 *
 * Stream ids use the synthetic placeholder only. The `url` mimics the engine's own
 * `/cast/s/{token}.ts` address on a documentation-range host.
 */

import type { MockResponse } from "./ops.ts";

const PLACEHOLDER = "cid:0123456789abcdef0123456789abcdef01234567";

export const MOCK_CAST_TARGETS = [
  {
    id: "a1b2c3d4e5f60718",
    name: "Living room TV",
    manufacturer: "Example Displays",
    model: "Panel 55",
    address: "192.0.2.21",
  },
  {
    id: "0f1e2d3c4b5a6978",
    name: "Kitchen speaker",
    manufacturer: "Example Audio",
    model: null,
    address: "192.0.2.22",
  },
  {
    id: "9a8b7c6d5e4f3021",
    name: "Upstairs bedroom renderer with a deliberately long friendly name for layout checks",
    manufacturer: "Example Corporation of Very Long Manufacturer Names",
    model: "Media Renderer Model 2000 Extended Edition",
    address: "198.51.100.7",
  },
];

interface MockCast {
  network: string;
  id: string;
  token: number;
}

function seed(): Map<string, MockCast> {
  return new Map([["a1b2c3d4e5f60718", { network: "ace", id: PLACEHOLDER, token: 1 }]]);
}

let casts = seed();
let nextToken = 2;

/** Restores the synthetic casts (tests call it between cases). */
export function resetMockCasts() {
  casts = seed();
  nextToken = 2;
}

const bareNotFound: MockResponse = { status: 404 };

function castUrl(token: number): string {
  return `http://192.0.2.10:6878/cast/s/${token.toString(16).padStart(32, "0")}.ts`;
}

function flatError(status: number, code: string, message: string): MockResponse {
  return { status, body: { error: code, message } };
}

/** Answers a cast route or the `nas` engine's cast feature flag; null for anything else. */
export function mockCastAnswer(method: string, url: string, body?: string): MockResponse | null {
  const match = /^\/e\/([^/?]+)(\/[^?]*)(?:\?(.*))?$/.exec(url);
  if (!match) return null;
  const engineId = decodeURIComponent(match[1] as string);
  const route = match[2] as string;
  if (engineId === "office" || engineId === "2") return null;

  if (method === "GET" && route === "/engine") {
    return { status: 200, body: { features: { cast: engineId !== "nas" } } };
  }
  if (!route.startsWith("/cast/")) return null;
  if (engineId === "nas") return bareNotFound;

  if (method === "GET" && route === "/cast/targets") {
    const refreshed = /(^|&)refresh=(1|true)(&|$)/.test(match[3] ?? "");
    return { status: 200, body: { targets: MOCK_CAST_TARGETS, age_secs: refreshed ? 0 : 12 } };
  }
  const command = /^\/cast\/targets\/([^/]+)\/(play|stop|status)$/.exec(route);
  if (!command) return bareNotFound;
  const target = decodeURIComponent(command[1] as string);
  const known = MOCK_CAST_TARGETS.some((item) => item.id === target);
  if (!known) return flatError(404, "unknown_target", "unknown renderer");

  switch (`${method} ${command[2]}`) {
    case "GET status": {
      const cast = casts.get(target);
      return {
        status: 200,
        body: {
          target,
          transport_state: cast ? "PLAYING" : "STOPPED",
          transport_status: "OK",
          speed: "1",
          cast: cast
            ? {
                network: cast.network,
                id: cast.id,
                url: castUrl(cast.token),
                stream_connections: 1,
              }
            : null,
          fetching: cast !== undefined,
        },
      };
    }
    case "POST play": {
      // The Vite mock server does not pass request bodies; tests do.
      let request: { network?: unknown; id?: unknown } =
        body === undefined ? { network: "ace", id: PLACEHOLDER } : {};
      try {
        if (body !== undefined) request = JSON.parse(body) as typeof request;
      } catch {
        // Falls through to the validation error below.
      }
      if (typeof request.network !== "string" || typeof request.id !== "string") {
        return flatError(400, "invalid_request", "expected a JSON body");
      }
      if (request.network !== "ace" && request.network !== "tvbus") {
        return flatError(400, "unknown_network", "unknown network");
      }
      // The kitchen speaker stands in for a renderer that refuses media.
      if (target === "0f1e2d3c4b5a6978") {
        return {
          status: 502,
          body: { error: "renderer_fault", message: "fault", upnp_error: 714 },
        };
      }
      const token = nextToken++;
      casts.set(target, { network: request.network, id: request.id, token });
      return {
        status: 200,
        body: { target, network: request.network, id: request.id, url: castUrl(token) },
      };
    }
    case "POST stop":
      casts.delete(target);
      return { status: 204 };
    default:
      return bareNotFound;
  }
}
