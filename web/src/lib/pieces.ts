/**
 * `GET /streams/{network}/{id}/pieces`: the live piece window near the edge, one state per
 * piece. A missing or mistyped field reads as `null`, never as a made-up zero.
 */

export type PieceState = "played" | "have" | "requested" | "evicted" | "missing";

/** The engine's one-character codes. */
const CODES: Record<string, PieceState> = {
  p: "played",
  h: "have",
  r: "requested",
  e: "evicted",
  m: "missing",
};

/** Legend and summary order: what plays next first. */
export const PIECE_STATES: readonly PieceState[] = [
  "played",
  "have",
  "requested",
  "missing",
  "evicted",
];

export const PIECE_STATE_LABELS: Record<PieceState, string> = {
  played: "played",
  have: "held",
  requested: "requested",
  missing: "missing",
  evicted: "evicted",
};

export const PIECE_STATE_HINTS: Record<PieceState, string> = {
  played: "behind the playback position",
  have: "downloaded, waiting for output",
  requested: "requested from peers, in flight",
  missing: "not held and not requested yet",
  evicted: "no connected peer can serve it any more",
};

export type PieceCounts = Record<PieceState, number>;

export interface PieceWindow {
  from: number;
  to: number;
  /** The next piece Outpace outputs. */
  pos: number;
  /** The next piece not fully handed to viewers; null before the first output. */
  delivered: number | null;
  /** The corroborated live head. */
  head: number | null;
  /** The request head: the highest piece Outpace may request. */
  last: number | null;
  liveFirst: number | null;
  liveLast: number | null;
  truncated: boolean;
  /** One state per piece from `from` to `to`; unknown codes read as missing. */
  states: PieceState[];
  counts: PieceCounts;
  /** Peers holding a request, by piece. */
  inFlight: Map<number, number>;
  ageMs: number | null;
}

type Json = Record<string, unknown>;

function obj(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function int(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

export function countStates(states: readonly PieceState[]): PieceCounts {
  const counts: PieceCounts = { played: 0, have: 0, requested: 0, evicted: 0, missing: 0 };
  for (const state of states) counts[state] += 1;
  return counts;
}

/**
 * Parses the `window` member. Returns null for `"window": null` (still starting, or a source
 * without a piece window) and for a window this dashboard cannot read.
 */
export function parsePieceWindow(body: unknown): PieceWindow | null {
  const window = obj(obj(body)?.window);
  if (!window) return null;
  const from = int(window.from);
  const to = int(window.to);
  const pos = int(window.pos);
  if (from === null || to === null || pos === null || to < from) return null;
  const raw = typeof window.states === "string" ? window.states : "";
  // At most 512 pieces by contract; the cap keeps a misbehaving answer from flooding the DOM.
  const states = [...raw.slice(0, 1024)].map((code) => CODES[code] ?? "missing");
  const sent = obj(window.counts);
  const own = countStates(states);
  const counts: PieceCounts = { ...own };
  if (sent) {
    for (const state of PIECE_STATES) counts[state] = int(sent[state]) ?? own[state];
  }
  const inFlight = new Map<number, number>();
  if (Array.isArray(window.in_flight)) {
    for (const pair of window.in_flight) {
      if (!Array.isArray(pair)) continue;
      const piece = int(pair[0]);
      const peers = int(pair[1]);
      if (piece !== null && peers !== null) inFlight.set(piece, peers);
    }
  }
  return {
    from,
    to,
    pos,
    delivered: int(window.delivered),
    head: int(window.head),
    last: int(window.last),
    liveFirst: int(window.live_first),
    liveLast: int(window.live_last),
    truncated: window.truncated === true,
    states,
    counts,
    inFlight,
    ageMs: int(window.age_ms),
  };
}

/** The piece a marker points at, when it falls inside the described window. */
export function markerIndex(window: PieceWindow, piece: number | null): number | null {
  if (piece === null || piece < window.from || piece > window.from + window.states.length - 1) {
    return null;
  }
  return piece - window.from;
}

/** Contiguous pieces from `pos` onward that are held: what is ready to play next. */
export function readyAhead(window: PieceWindow): number {
  const start = markerIndex(window, window.pos);
  if (start === null) return 0;
  let ready = 0;
  for (let i = start; i < window.states.length && window.states[i] === "have"; i++) ready += 1;
  return ready;
}

/** One sentence for screen readers: the strip itself is colors only. */
export function describeWindow(window: PieceWindow): string {
  const unknown = "unknown";
  const counts = PIECE_STATES.map(
    (state) => `${window.counts[state]} ${PIECE_STATE_LABELS[state]}`,
  ).join(", ");
  const { inFlight: total, multi, unassigned } = inFlightSummary(window);
  const peers =
    window.liveFirst === null || window.liveLast === null
      ? "Peers advertise no range."
      : `Peers advertise ${window.liveFirst} to ${window.liveLast}.`;
  return [
    `Pieces ${window.from} to ${window.to}: ${counts}.`,
    `Playback position ${window.pos}, ${readyAhead(window)} held pieces ready after it.`,
    `Delivered ${window.delivered ?? "none yet"}.`,
    `Live head ${window.head ?? unknown}.`,
    `Request head ${window.last ?? unknown}.`,
    peers,
    `${total} in flight, ${multi} from 2 or more peers, ${unassigned} unassigned.`,
    window.truncated
      ? "The window is truncated before the request head."
      : "The window reaches the request head.",
    `Snapshot ${window.ageMs === null ? "age unknown" : `${window.ageMs} ms old`}.`,
  ].join(" ");
}

/** Requested pieces, and how many of them 2+ peers or no peer hold a request for. */
export function inFlightSummary(window: PieceWindow): {
  inFlight: number;
  multi: number;
  unassigned: number;
} {
  const peers = [...window.inFlight.values()];
  return {
    inFlight: peers.length,
    multi: peers.filter((count) => count > 1).length,
    unassigned: peers.filter((count) => count === 0).length,
  };
}
