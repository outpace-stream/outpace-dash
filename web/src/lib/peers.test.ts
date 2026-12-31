import { describe, expect, it } from "vitest";

import { NONE } from "@/lib/format";
import {
  DEFAULT_SORT,
  formatClient,
  formatDelivery,
  formatPercent,
  formatTimeouts,
  formatWindow,
  nextSort,
  type Peer,
  parsePeers,
  peerFlags,
  sortPeers,
  sourceLabel,
} from "@/lib/peers";

const engineRow = {
  address: "192.0.2.9:8621",
  direction: "out",
  source: "pex",
  client: { version: "3017100", platform: "2" },
  distance_from_source: 2,
  seeder: false,
  am_choking: true,
  am_interested: true,
  peer_choking: false,
  peer_interested: true,
  window: { min_piece: 1200, max_piece: 1299 },
  has_percent: 100.0,
  download_rate: 81920,
  upload_rate: 0,
  downloaded: 4194304,
  uploaded: 0,
  connected_ms: 52000,
  delivery_ms: 210,
  unanswered_timeouts: 0,
};

function peer(overrides: Partial<Peer>): Peer {
  const [base] = parsePeers({ peers: [engineRow] });
  if (!base) throw new Error("no base peer");
  return { ...base, ...overrides };
}

describe("parsePeers", () => {
  it("maps every field of the engine's documented row", () => {
    expect(parsePeers({ network: "ace", id: "x", peers: [engineRow] })).toEqual([
      {
        address: "192.0.2.9:8621",
        direction: "out",
        source: "pex",
        clientVersion: "3017100",
        clientPlatform: "2",
        distanceFromSource: 2,
        seeder: false,
        amChoking: true,
        amInterested: true,
        peerChoking: false,
        peerInterested: true,
        minPiece: 1200,
        maxPiece: 1299,
        hasPercent: 100,
        downloadRate: 81920,
        uploadRate: 0,
        downloaded: 4194304,
        uploaded: 0,
        connectedMs: 52000,
        deliveryMs: 210,
        unansweredTimeouts: 0,
      },
    ]);
  });

  it("reads private-mode and missing fields as null, never as zero", () => {
    const [row] = parsePeers({
      peers: [
        {
          address: null,
          direction: "in",
          source: null,
          client: null,
          distance_from_source: null,
          has_percent: null,
        },
      ],
    });
    expect(row).toMatchObject({
      address: null,
      direction: "in",
      source: null,
      clientVersion: null,
      clientPlatform: null,
      distanceFromSource: null,
      seeder: false,
      hasPercent: null,
      downloadRate: null,
      minPiece: null,
      connectedMs: null,
      deliveryMs: null,
      unansweredTimeouts: null,
    });
  });

  it("keeps large client codes exact and accepts numeric ones", () => {
    const [big, numeric] = parsePeers({
      peers: [
        { client: { version: "9007199254740993", platform: null } },
        { client: { version: 3017100, platform: 2 } },
      ],
    });
    expect(big?.clientVersion).toBe("9007199254740993");
    expect(numeric).toMatchObject({ clientVersion: "3017100", clientPlatform: "2" });
  });

  it("derives seeder from a zero distance when the field is missing", () => {
    expect(parsePeers({ peers: [{ distance_from_source: 0 }] })[0]?.seeder).toBe(true);
  });

  it("ignores malformed bodies and rows", () => {
    expect(parsePeers(null)).toEqual([]);
    expect(parsePeers({ peers: "nope" })).toEqual([]);
    expect(parsePeers({ peers: [1, null, {}] })).toHaveLength(1);
  });
});

describe("sortPeers", () => {
  const a = peer({ address: "192.0.2.10:8621", downloadRate: 100, downloaded: 5 });
  const b = peer({ address: "192.0.2.9:8621", downloadRate: 300, downloaded: 1 });
  const c = peer({ address: "198.51.100.1:1", downloadRate: null, downloaded: 9 });
  const d = peer({ address: "203.0.113.4:8621", downloadRate: 100, downloaded: 50 });

  it("defaults to download rate, highest first, unknown last", () => {
    expect(DEFAULT_SORT).toEqual({ key: "downloadRate", direction: "desc" });
    expect(sortPeers([a, b, c, d], DEFAULT_SORT).map((p) => p.address)).toEqual([
      b.address,
      d.address, // ties broken by bytes downloaded
      a.address,
      c.address,
    ]);
  });

  it("keeps unknown values last in ascending order too", () => {
    expect(
      sortPeers([c, a, b], { key: "downloadRate", direction: "asc" }).map((p) => p.address),
    ).toEqual([a.address, b.address, c.address]);
  });

  it("sorts by delivery time, slowest first, with unknown times last both ways", () => {
    const fast = peer({ address: "192.0.2.1:1", deliveryMs: 95 });
    const slow = peer({ address: "192.0.2.2:1", deliveryMs: 2600 });
    const unknown = peer({ address: "192.0.2.3:1", deliveryMs: null });
    const first = nextSort(DEFAULT_SORT, "delivery");
    expect(sortPeers([unknown, fast, slow], first)).toEqual([slow, fast, unknown]);
    expect(sortPeers([unknown, slow, fast], nextSort(first, "delivery"))).toEqual([
      fast,
      slow,
      unknown,
    ]);
  });

  it("sorts IPv4 addresses numerically, hidden addresses last", () => {
    const hidden = peer({ address: null });
    const v6 = peer({ address: "[2001:db8::1]:8621" });
    expect(
      sortPeers([hidden, c, a, v6, b], { key: "address", direction: "asc" }).map((p) => p.address),
    ).toEqual([b.address, a.address, c.address, v6.address, null]);
  });

  it("sorts bare IPv4 addresses, as served broadcast peers report them, numerically", () => {
    const low = peer({ address: "9.0.0.1" });
    const high = peer({ address: "10.0.0.1" });
    expect(
      sortPeers([high, low], { key: "address", direction: "asc" }).map((p) => p.address),
    ).toEqual(["9.0.0.1", "10.0.0.1"]);
  });

  it("keeps unknown origins last in both directions", () => {
    const inPex = peer({ address: "192.0.2.1:1", direction: "in", source: "pex" });
    const outDisc = peer({ address: "192.0.2.2:1", direction: "out", source: "discovery" });
    const outUnknown = peer({ address: "192.0.2.3:1", direction: "out", source: null });
    const unknown = peer({ address: "192.0.2.4:1", direction: null, source: null });
    const order = (direction: "asc" | "desc") =>
      sortPeers([unknown, outUnknown, outDisc, inPex], { key: "origin", direction }).map(
        (p) => p.address,
      );
    expect(order("asc")).toEqual([
      inPex.address,
      outDisc.address,
      outUnknown.address,
      unknown.address,
    ]);
    expect(order("desc")).toEqual([
      outDisc.address,
      outUnknown.address,
      inPex.address,
      unknown.address,
    ]);
  });

  it("breaks ties by address numerically", () => {
    const tie = { downloadRate: 7, downloaded: 7 };
    const ten = peer({ ...tie, address: "192.0.2.10:8621" });
    const nine = peer({ ...tie, address: "192.0.2.9:8621" });
    const hidden = peer({ ...tie, address: null });
    expect(sortPeers([hidden, ten, nine], DEFAULT_SORT).map((p) => p.address)).toEqual([
      nine.address,
      ten.address,
      null,
    ]);
  });

  it("does not mutate its input", () => {
    const list = [a, b];
    sortPeers(list, DEFAULT_SORT);
    expect(list).toEqual([a, b]);
  });

  it("flips on a second click and starts each column in its natural order", () => {
    expect(nextSort(DEFAULT_SORT, "downloadRate")).toEqual({
      key: "downloadRate",
      direction: "asc",
    });
    expect(nextSort(DEFAULT_SORT, "address")).toEqual({ key: "address", direction: "asc" });
    expect(nextSort(DEFAULT_SORT, "connected")).toEqual({ key: "connected", direction: "desc" });
  });
});

describe("peer display", () => {
  it("summarizes choke and interest both ways", () => {
    expect(peerFlags(peer({})).map((f) => f.code)).toEqual(["D", "u"]);
    expect(
      peerFlags(peer({ peerChoking: true, amChoking: false, seeder: true })).map((f) => f.code),
    ).toEqual(["S", "d", "U"]);
    expect(peerFlags(peer({ amInterested: false, peerInterested: false }))).toEqual([]);
    // Unknown peer choke state: neither D nor d.
    expect(peerFlags(peer({ peerChoking: null })).map((f) => f.code)).toEqual(["u"]);
  });

  it("formats delivery times and flags only peers with unanswered timeouts", () => {
    expect(formatDelivery(210)).toBe("210 ms");
    expect(formatDelivery(2600)).toBe("2.6s");
    expect(formatDelivery(null)).toBe(NONE);
    expect(formatTimeouts(peer({ unansweredTimeouts: 1 }))).toBe("1 timeout");
    expect(formatTimeouts(peer({ unansweredTimeouts: 2 }))).toBe("2 timeouts");
    expect(formatTimeouts(peer({ unansweredTimeouts: 0 }))).toBeNull();
    expect(formatTimeouts(peer({ unansweredTimeouts: null }))).toBeNull();
  });

  it("formats percentages, windows, clients and sources", () => {
    expect(formatPercent(100)).toBe("100%");
    expect(formatPercent(62.5)).toBe("62.5%");
    expect(formatPercent(0)).toBe("0%");
    expect(formatPercent(null)).toBeNull();
    expect(formatWindow(peer({}))).toBe("1200–1299");
    expect(formatWindow(peer({ minPiece: null }))).toBeNull();
    expect(formatClient(peer({}))).toBe("v3017100 · platform 2");
    expect(formatClient(peer({ clientVersion: null, clientPlatform: null }))).toBeNull();
    expect(sourceLabel("warm_cache")).toBe("warm cache");
    expect(sourceLabel("something_new")).toBe("something new");
    expect(sourceLabel(null)).toBeNull();
  });
});
