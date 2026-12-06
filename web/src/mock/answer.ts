import { mockBroadcastAnswer } from "./broadcasts.ts";
import { type MockAnswer, mockEngineAnswer } from "./streams.ts";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Answers one proxied engine request from the synthetic engines: broadcast routes from
 * `broadcasts.ts`, stream routes from `streams.ts`. `/engine` merges both summaries so the
 * session totals and the broadcast features come back together.
 */
export function mockAnswer(method: string, url: string, body?: string): MockAnswer | null {
  const broadcast = mockBroadcastAnswer(method, url, body);
  const streams = mockEngineAnswer(method, url);
  if (
    broadcast?.status === 200 &&
    streams?.status === 200 &&
    isObject(broadcast.body) &&
    isObject(streams.body)
  ) {
    return { status: 200, body: { ...streams.body, ...broadcast.body } };
  }
  return broadcast ?? streams;
}
