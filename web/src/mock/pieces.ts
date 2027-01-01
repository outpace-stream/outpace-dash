/**
 * Synthetic `GET /streams/{network}/{id}/pieces` answers: a 512-piece-or-smaller window that
 * advances with the clock. Streams that are not playing answer `"window": null` (still starting,
 * or a start that failed, as the engine does while `/status` knows the stream); unknown streams
 * fall through to a bare 404.
 */

import type { MockAnswer } from "./streams.ts";
import { mockStreamsByEngine, TVBUS_PLACEHOLDER } from "./streams.ts";

const MOCK_START_MS = Date.now();

interface Shape {
  /** Played pieces kept before `pos`. */
  played: number;
  /** Pieces from `pos` to the request head. */
  ahead: number;
  /** Held pieces right after `pos`. */
  held: number;
  /**
   * Evicted pieces right after the held run: pieces at or after `pos` that no connected peer
   * holds any more (everything behind `pos` is played).
   */
  evicted: number;
}

const SHAPES: Record<string, Shape> = {
  "home ace cid:0123456789abcdef0123456789abcdef01234567": {
    played: 16,
    ahead: 96,
    held: 18,
    evicted: 2,
  },
  "home ace ih:0123456789abcdef0123456789abcdef01234567": {
    played: 16,
    ahead: 40,
    held: 4,
    evicted: 3,
  },
  // TVBus requests at most 16 blocks ahead.
  [`home tvbus ${TVBUS_PLACEHOLDER}`]: { played: 16, ahead: 16, held: 10, evicted: 0 },
};

const DEFAULT_SHAPE: Shape = { played: 16, ahead: 64, held: 10, evicted: 0 };

function windowJson(shape: Shape, nowMs: number, index: number) {
  const tick = Math.floor(Math.max(0, nowMs - MOCK_START_MS) / 2000);
  const pos = 1_200 + tick;
  const from = pos - shape.played;
  const to = pos + shape.ahead - 1;
  const states: string[] = [];
  const inFlight: [number, number][] = [];
  for (let piece = from; piece <= to; piece++) {
    const offset = piece - pos;
    let state: string;
    if (offset < 0) state = "p";
    else if (offset < shape.held) state = "h";
    else if (offset < shape.held + shape.evicted) state = "e";
    else {
      // Requests run ahead of the held run, thinning out toward the edge; the pattern shifts
      // with the clock so the strip visibly moves.
      const k = (piece * 7 + index * 3 + tick) % 11;
      const near = offset < shape.held + 24;
      state = near ? (k < 6 ? "r" : k < 9 ? "h" : "m") : k < 3 ? "r" : "m";
    }
    if (state === "r") inFlight.push([piece, (piece + tick) % 5 === 0 ? 2 : 1]);
    states.push(state);
  }
  const count = (code: string) => states.filter((s) => s === code).length;
  return {
    from,
    to,
    pos,
    delivered: pos - 1,
    head: to - 2,
    last: to,
    live_first: pos - 100,
    live_last: to - 2,
    truncated: false,
    states: states.join(""),
    counts: {
      played: count("p"),
      have: count("h"),
      requested: count("r"),
      evicted: count("e"),
      missing: count("m"),
    },
    in_flight: inFlight,
    age_ms: 40 + (tick % 5) * 30,
  };
}

/** Answers `GET /e/{engine}/streams/{network}/{id}/pieces`, or null for any other request. */
export function mockPiecesAnswer(
  method: string,
  rawPath: string,
  nowMs = Date.now(),
): MockAnswer | null {
  if (method !== "GET") return null;
  const path = rawPath.split("?")[0] ?? "";
  const match = /^\/e\/([^/]+)\/streams\/([^/]+)\/([^/]+)\/pieces$/.exec(path);
  if (!match) return null;
  const [engineId, network, id] = match.slice(1).map(decodeURIComponent) as [
    string,
    string,
    string,
  ];
  const streams = mockStreamsByEngine[engineId] ?? [];
  const index = streams.findIndex((s) => s.network === network && s.id === id);
  const stream = streams[index];
  if (!stream) return null;
  const playing = stream.status.phase === "playing";
  const shape = SHAPES[`${engineId} ${network} ${id}`] ?? DEFAULT_SHAPE;
  return {
    status: 200,
    body: { network, id, window: playing ? windowJson(shape, nowMs, index) : null },
  };
}
