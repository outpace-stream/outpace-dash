import { mockBroadcastAnswer } from "./broadcasts.ts";
import { mockCastAnswer } from "./cast.ts";
import { mockListsAnswer } from "./lists.ts";
import { mockLogAnswer } from "./log.ts";
import { type MockResponse, opsMockResponse } from "./ops.ts";
import { mockPeersAnswer } from "./peers.ts";
import { mockPiecesAnswer } from "./pieces.ts";
import { mockPlayAnswer, mockPlayEngineSummary } from "./play.ts";
import { mockPropertiesAnswer } from "./properties.ts";
import { mockEngineAnswer } from "./streams.ts";

export type { MockResponse };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Merges plain objects key by key; later values win, nested objects merge. */
function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>) {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key];
    target[key] = isObject(existing) && isObject(value) ? deepMerge({ ...existing }, value) : value;
  }
  return target;
}

/**
 * Answers one proxied engine request from the synthetic engines: broadcast routes from
 * `broadcasts.ts`, channel lists from `lists.ts`, cast routes from `cast.ts`, operations routes from `ops.ts`, per-stream peers,
 * pieces and log from `peers.ts`, `pieces.ts` and `log.ts`, stream routes from `streams.ts` (which win for
 * the streams they list), and the Play page's routes (search, starts, manifests and the status of
 * streams it started) from `play.ts`. `GET /engine`
 * merges every summary into one, so session totals, features, network status and the
 * configuration come back together, as a real engine reports them.
 */
export function mockAnswer(method: string, url: string, body?: string): MockResponse | null {
  const match = /^\/e\/([^/?]+)(\/[^?]*)/.exec(url);
  if (!match) return null;
  const engineId = decodeURIComponent(match[1] as string);
  const route = match[2] as string;
  const writes = mockPropertiesAnswer(method, engineId, route, body);
  if (writes) return writes;
  const detail =
    mockPeersAnswer(method, url) ?? mockPiecesAnswer(method, url) ?? mockLogAnswer(method, url);
  if (detail) return detail;
  const lists = mockListsAnswer(method, url, body);
  if (lists) return lists;
  const broadcast = mockBroadcastAnswer(method, url, body);
  const ops = opsMockResponse(method, engineId, route);
  const streams = mockEngineAnswer(method, url);
  const cast = mockCastAnswer(method, url, body);

  if (method === "GET" && route === "/engine") {
    const parts = [ops, streams, broadcast, cast, mockPlayEngineSummary(engineId)];
    const failure = parts.find((part) => part && part.status >= 500);
    if (failure) return failure;
    const bodies = parts.filter(
      (part): part is MockResponse & { body: Record<string, unknown> } =>
        part?.status === 200 && isObject(part.body),
    );
    if (bodies.length === 0) return broadcast ?? ops ?? streams;
    return { status: 200, body: bodies.reduce((acc, part) => deepMerge(acc, part.body), {}) };
  }
  const answer = broadcast ?? cast ?? ops;
  if (answer) return answer;
  if (streams && streams.status !== 404) return streams;
  return mockPlayAnswer(method, url) ?? streams;
}
