/**
 * Synthetic `GET /streams/{network}/{id}/peers` answers. Addresses come from the documentation
 * ranges only (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24); `nas` runs in private peer mode,
 * so its peers carry no address. Streams the engine lists but that have no peers yet answer an
 * empty list, unknown streams a bare 404 like the engine.
 */

import type { MockAnswer } from "./streams.ts";
import { mockStreamsByEngine, TVBUS_PLACEHOLDER } from "./streams.ts";

interface MockPeer {
  address: string;
  direction: "in" | "out";
  source: string | null;
  version: string | null;
  platform: string | null;
  distance: number | null;
  peerChoking: boolean;
  peerInterested: boolean;
  amChoking: boolean;
  has: number | null;
  /** The peer advertises no pieces, so its window is null. */
  offersNothing?: boolean;
  /** Average bytes per second; the answer wobbles around it. */
  down: number;
  up: number;
  /** Average piece delivery time; null before the first completed piece. */
  delivery: number | null;
  /** Request timeouts in a row. */
  timeouts: number;
  /** Seconds connected when the mock started; ages grow from there. */
  age: number;
}

const peer = (overrides: Partial<MockPeer> & Pick<MockPeer, "address">): MockPeer => ({
  direction: "out",
  source: "discovery",
  version: "3017100",
  platform: "2",
  distance: 2,
  peerChoking: false,
  peerInterested: false,
  amChoking: true,
  has: 100,
  down: 0,
  up: 0,
  delivery: 210,
  timeouts: 0,
  age: 600,
  ...overrides,
});

const channelA: MockPeer[] = [
  peer({ address: "192.0.2.14:8621", source: "pex", down: 410_000, delivery: 340, age: 2_400 }),
  peer({ address: "198.51.100.7:8621", distance: 1, down: 820_000, age: 3_100 }),
  peer({
    address: "203.0.113.200:9910",
    distance: 0,
    source: "source_announce",
    down: 1_150_000,
    delivery: 95,
    age: 3_300,
  }),
  peer({
    address: "192.0.2.77:8621",
    direction: "in",
    source: "incoming",
    peerInterested: true,
    amChoking: false,
    down: 95_000,
    delivery: 2_600,
    timeouts: 2,
    up: 320_000,
    has: 62.5,
    age: 480,
  }),
  peer({
    address: "198.51.100.42:51413",
    source: "warm_cache",
    peerChoking: true,
    down: 0,
    delivery: null,
    has: 12.5,
    age: 75,
    version: null,
    platform: null,
  }),
  peer({
    address: "203.0.113.9:8621",
    source: null,
    delivery: null,
    has: null,
    age: 1,
    distance: null,
  }),
];

const channelB: MockPeer[] = [
  peer({ address: "192.0.2.201:8621", source: "pex", down: 260_000, age: 900 }),
  peer({ address: "203.0.113.55:8621", distance: 1, down: 150_000, age: 1_300, has: 87.5 }),
];

const channelC: MockPeer[] = [
  peer({ address: "192.0.2.5:8621", distance: 1, down: 210_000, age: 1_200 }),
  peer({ address: "192.0.2.6:8621", source: "pex", down: 90_000, age: 640, has: 75 }),
  peer({ address: "192.0.2.7:8621", source: "warm_cache", peerChoking: true, has: 25, age: 30 }),
];

/** TVBus peers send a player version and no distance, and one that just joined offers nothing. */
const tvbusPeer = (overrides: Partial<MockPeer> & Pick<MockPeer, "address">): MockPeer =>
  peer({ version: "651", platform: null, distance: null, amChoking: false, ...overrides });

const tvbusChannel: MockPeer[] = [
  tvbusPeer({ address: "192.0.2.30:4100", down: 340_000, delivery: 180, age: 320 }),
  tvbusPeer({
    address: "198.51.100.61:4177",
    source: "pex",
    down: 185_000,
    up: 20_000,
    peerInterested: true,
    has: 87.5,
    age: 210,
  }),
  tvbusPeer({
    address: "203.0.113.84:50112",
    direction: "in",
    source: "incoming",
    up: 25_000,
    peerInterested: true,
    delivery: null,
    has: 0,
    offersNothing: true,
    age: 12,
  }),
];

const PEERS: Record<string, MockPeer[]> = {
  "home ace cid:0123456789abcdef0123456789abcdef01234567": channelA,
  "home ace ih:0123456789abcdef0123456789abcdef01234567": channelB,
  [`home tvbus ${TVBUS_PLACEHOLDER}`]: tvbusChannel,
  "nas ace ih:0123456789abcdef0123456789abcdef01234567": channelC,
};

/** Engines in private peer mode, matching the network policy in `ops.ts`. */
const PRIVATE_ENGINES = new Set(["nas"]);

/** When the mock started: every peer's connection time counts from here, so newcomers stay new. */
const MOCK_START_MS = Date.now();

function peerJson(p: MockPeer, redact: boolean, nowMs: number, index: number) {
  const nowS = nowMs / 1000;
  const wobble = 1 + 0.1 * Math.sin(nowS / 5 + index);
  const connected = p.age + Math.max(0, nowMs - MOCK_START_MS) / 1000;
  const head = 1_200 + (Math.floor(nowS / 2) % 1_000);
  return {
    address: redact ? null : p.address,
    direction: p.direction,
    source: p.source,
    // The engine always sends the object; unknown codes are null fields.
    client: { version: p.version, platform: p.platform },
    distance_from_source: p.distance,
    seeder: p.distance === 0,
    am_choking: p.amChoking,
    am_interested: true,
    peer_choking: p.peerChoking,
    peer_interested: p.peerInterested,
    window: p.offersNothing
      ? null
      : { min_piece: head - 100, max_piece: head - (p.has === null ? 40 : 0) },
    has_percent: p.has,
    download_rate: Math.round(p.down * wobble),
    upload_rate: Math.round(p.up * wobble),
    downloaded: Math.round(p.down * connected),
    uploaded: Math.round(p.up * connected),
    connected_ms: Math.round(connected * 1000),
    // `nas` plays an engine older than v1.7.0, which sends neither field.
    ...(redact ? {} : { delivery_ms: p.delivery, unanswered_timeouts: p.timeouts }),
  };
}

/** Answers `GET /e/{engine}/streams/{network}/{id}/peers`, or null for any other request. */
export function mockPeersAnswer(
  method: string,
  rawPath: string,
  nowMs = Date.now(),
): MockAnswer | null {
  if (method !== "GET") return null;
  const path = rawPath.split("?")[0] ?? "";
  const match = /^\/e\/([^/]+)\/streams\/([^/]+)\/([^/]+)\/peers$/.exec(path);
  if (!match) return null;
  const [engineId, network, id] = match.slice(1).map(decodeURIComponent) as [
    string,
    string,
    string,
  ];
  const stream = mockStreamsByEngine[engineId]?.find((s) => s.network === network && s.id === id);
  if (!stream) return null;
  const redact = PRIVATE_ENGINES.has(engineId);
  const peers = PEERS[`${engineId} ${network} ${id}`] ?? [];
  const running = stream.status.phase === "playing";
  return {
    status: 200,
    body: {
      network,
      id,
      peers: running ? peers.map((p, index) => peerJson(p, redact, nowMs, index)) : [],
    },
  };
}
