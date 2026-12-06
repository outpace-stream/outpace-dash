import { mockBroadcastAnswer } from "./broadcasts.ts";
import { type MockAnswer, mockPlayAnswer, playFeatures } from "./play.ts";
import { mockEngineAnswer } from "./streams.ts";

export type { MockAnswer } from "./play.ts";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One engine summary from the parts each mock owns; `features` objects are merged too. */
function mergeSummaries(parts: Record<string, unknown>[]): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  const features: Record<string, unknown> = {};
  for (const part of parts) {
    Object.assign(merged, part);
    if (isObject(part.features)) Object.assign(features, part.features);
  }
  return { ...merged, features };
}

/**
 * Answers one proxied engine request from the synthetic engines: broadcast routes from
 * `broadcasts.ts`, the Play page's routes (search, start, its streams' status and manifest) from
 * `play.ts`, and stream routes from `streams.ts` (which win for the streams they list). `/engine` merges every summary, so the session
 * totals, the broadcast features and the play features come back together.
 */
export function mockAnswer(method: string, url: string, body?: string): MockAnswer | null {
  const broadcast = mockBroadcastAnswer(method, url, body);
  const streams = mockEngineAnswer(method, url);
  const engine = /^\/e\/([^/?]+)\/engine(?:\?|$)/.exec(url);
  if (engine && method === "GET") {
    if (streams?.status !== 200) return broadcast ?? streams;
    const parts = [streams.body, broadcast?.status === 200 ? broadcast.body : null].filter(
      isObject,
    );
    const play = playFeatures(decodeURIComponent(engine[1] ?? ""));
    if (play) parts.push({ features: play });
    return { status: 200, body: mergeSummaries(parts) };
  }
  if (broadcast) return broadcast;
  // The monitor's synthetic streams keep their own status; the Play mock covers the rest
  // (search, starts, manifests, and the status of streams it started).
  if (streams && streams.status !== 404) return streams;
  return mockPlayAnswer(method, url) ?? streams;
}
