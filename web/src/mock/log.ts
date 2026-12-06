/**
 * Synthetic `GET /streams/{network}/{id}/log` answers. A playing stream starts with a short
 * history and gains a peer event every 5 seconds, so `?since=` polling shows new entries. Seqs
 * start from the mock's start time in Unix microseconds, as the engine seeds them, so a restarted
 * dev server's entries follow the ones a still-open page already read. `nas` runs in private peer mode,
 * so peer events carry no address. Addresses come from the documentation ranges only.
 */

import type { MockAnswer } from "./streams.ts";
import { mockStreamsByEngine } from "./streams.ts";

const MOCK_START_MS = Date.now();
/** The engine's first seq: its start time in Unix microseconds (below 2^53). */
const SEQ_SEED = MOCK_START_MS * 1000;
/** Engine log capacity per stream (stream and peer events together). */
const CAPACITY = 200;
const PRIVATE_ENGINES = new Set(["nas"]);
const PEERS = ["192.0.2.14:8621", "198.51.100.7:8621", "203.0.113.9:8621", "192.0.2.77:8621"];

type Entry = Record<string, unknown> & { seq: number; at_ms: number; type: string };

/** History before the mock started, oldest first, as (seconds before start, event). */
const HISTORY: [number, Record<string, unknown>][] = [
  [900, { type: "stream_started" }],
  [899, { type: "stream_phase", previous: "resolving", phase: "connecting" }],
  [897, { type: "peer_joined", peer: 0 }],
  [896, { type: "stream_phase", previous: "connecting", phase: "buffering" }],
  [894, { type: "peer_joined", peer: 1 }],
  [892, { type: "stream_phase", previous: "buffering", phase: "playing" }],
  [640, { type: "stream_stalled", idle_ms: 10_400 }],
  [636, { type: "upstream_reconnect", count: 1, total: 1 }],
  [633, { type: "stream_recovered" }],
  [420, { type: "peers_changed", joined: 18, dropped: 3 }],
  [300, { type: "peer_dropped", peer: 1 }],
  [180, { type: "peer_joined", peer: 2 }],
  [60, { type: "upstream_reconnect", count: 2, total: 3 }],
];

function entriesFor(streamIndex: number, redact: boolean, nowMs: number): Entry[] {
  // Per-stream seq blocks keep each stream's seqs increasing; real engines interleave them.
  const base = SEQ_SEED + streamIndex * 100_000;
  const address = (peer: unknown) => (redact ? null : (PEERS[Number(peer) % PEERS.length] ?? null));
  const entries: Entry[] = HISTORY.map(([ago, event], index) => {
    const { peer, ...rest } = event;
    return {
      seq: base + index + 1,
      at_ms: MOCK_START_MS - ago * 1000,
      ...rest,
      ...(peer === undefined ? {} : { address: address(peer) }),
    } as Entry;
  });
  const ticks = Math.floor(Math.max(0, nowMs - MOCK_START_MS) / 5000);
  for (let tick = 1; tick <= ticks; tick++) {
    entries.push({
      seq: base + HISTORY.length + tick,
      at_ms: MOCK_START_MS + tick * 5000,
      type: tick % 2 === 1 ? "peer_joined" : "peer_dropped",
      address: address(3),
    });
  }
  return entries.slice(-CAPACITY);
}

/** Answers `GET /e/{engine}/streams/{network}/{id}/log[?since=]`, or null for any other request. */
export function mockLogAnswer(
  method: string,
  rawPath: string,
  nowMs = Date.now(),
): MockAnswer | null {
  if (method !== "GET") return null;
  const [path = "", query = ""] = rawPath.split("?");
  const match = /^\/e\/([^/]+)\/streams\/([^/]+)\/([^/]+)\/log$/.exec(path);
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
  const raw = new URLSearchParams(query).get("since");
  if (raw !== null && !/^\d+$/.test(raw)) {
    return { status: 400, body: "since takes a log seq (an integer)" };
  }
  const playing = stream.status.phase === "playing";
  // A start without a running session has an empty log, as on the engine.
  const all = playing ? entriesFor(index, PRIVATE_ENGINES.has(engineId), nowMs) : [];
  const lastSeq = all.at(-1)?.seq ?? 0;
  let since = raw === null ? 0 : Number(raw);
  // A since the engine never handed out (it restarted) reads as 0.
  if (since > lastSeq) since = 0;
  const entries = all.filter((entry) => entry.seq > since);
  const oldest = all[0]?.seq ?? 0;
  return {
    status: 200,
    body: {
      network,
      id,
      capacity: CAPACITY,
      running: playing,
      last_seq: lastSeq,
      truncated: since + 1 < oldest && since > 0,
      entries,
    },
  };
}
