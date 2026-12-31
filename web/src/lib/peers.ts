/**
 * `GET /streams/{network}/{id}/peers`: the swarm peers a running live stream downloads from.
 * A missing or mistyped field reads as `null`, never as a made-up zero.
 */

import { formatMs } from "@/lib/format";

export type PeerDirection = "in" | "out";

export interface Peer {
  /** `ip:port`; null in private peer mode, which never exposes peer endpoints. */
  address: string | null;
  direction: PeerDirection | null;
  /** `discovery`, `pex`, `source_announce`, `warm_cache`, `incoming`, or null when unrecorded. */
  source: string | null;
  /** AceStream version and platform codes, as decimal strings (they can exceed 2^53). */
  clientVersion: string | null;
  clientPlatform: string | null;
  distanceFromSource: number | null;
  seeder: boolean;
  amChoking: boolean | null;
  amInterested: boolean | null;
  peerChoking: boolean | null;
  peerInterested: boolean | null;
  minPiece: number | null;
  maxPiece: number | null;
  /** 0 to 100. */
  hasPercent: number | null;
  /** Bytes per second. */
  downloadRate: number | null;
  uploadRate: number | null;
  /** Bytes. */
  downloaded: number | null;
  uploaded: number | null;
  connectedMs: number | null;
  /**
   * Moving average of a piece's request-to-completion time. Null before the peer completes a
   * piece, and from engines before v1.7.0.
   */
  deliveryMs: number | null;
  /** Request timeouts in a row without a new chunk. Null from engines before v1.7.0. */
  unansweredTimeouts: number | null;
}

type Json = Record<string, unknown>;

function obj(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** A client code: a decimal string, or a number from an engine that sends integers. */
function code(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return str(value);
}

export function parsePeer(value: unknown): Peer | null {
  const peer = obj(value);
  if (!peer) return null;
  const client = obj(peer.client);
  const window = obj(peer.window);
  const direction = peer.direction === "in" || peer.direction === "out" ? peer.direction : null;
  const distance = num(peer.distance_from_source);
  return {
    address: str(peer.address),
    direction,
    source: str(peer.source),
    clientVersion: code(client?.version),
    clientPlatform: code(client?.platform),
    distanceFromSource: distance,
    seeder: bool(peer.seeder) ?? distance === 0,
    amChoking: bool(peer.am_choking),
    amInterested: bool(peer.am_interested),
    peerChoking: bool(peer.peer_choking),
    peerInterested: bool(peer.peer_interested),
    minPiece: num(window?.min_piece),
    maxPiece: num(window?.max_piece),
    hasPercent: num(peer.has_percent),
    downloadRate: num(peer.download_rate),
    uploadRate: num(peer.upload_rate),
    downloaded: num(peer.downloaded),
    uploaded: num(peer.uploaded),
    connectedMs: num(peer.connected_ms),
    deliveryMs: num(peer.delivery_ms),
    unansweredTimeouts: num(peer.unanswered_timeouts),
  };
}

export function parsePeers(body: unknown): Peer[] {
  const peers = obj(body)?.peers;
  if (!Array.isArray(peers)) return [];
  return peers.map(parsePeer).filter((peer): peer is Peer => peer !== null);
}

export const SOURCE_LABELS: Record<string, string> = {
  discovery: "discovery",
  pex: "PEX",
  source_announce: "source announce",
  warm_cache: "warm cache",
  incoming: "incoming",
};

export function sourceLabel(source: string | null): string | null {
  return source === null ? null : (SOURCE_LABELS[source] ?? source.replaceAll("_", " "));
}

export type SortKey =
  | "address"
  | "origin"
  | "distance"
  | "window"
  | "has"
  | "delivery"
  | "downloadRate"
  | "uploadRate"
  | "downloaded"
  | "uploaded"
  | "connected";

export type SortDirection = "asc" | "desc";

export interface PeerSort {
  key: SortKey;
  direction: SortDirection;
}

/** Busiest upstream first. */
export const DEFAULT_SORT: PeerSort = { key: "downloadRate", direction: "desc" };

/** The direction a column sorts in on its first click: text ascending, measures descending. */
export function initialDirection(key: SortKey): SortDirection {
  return key === "address" || key === "origin" || key === "distance" ? "asc" : "desc";
}

/** Next sort after clicking `key`: a new column starts in its natural order, the same one flips. */
export function nextSort(current: PeerSort, key: SortKey): PeerSort {
  if (current.key !== key) return { key, direction: initialDirection(key) };
  return { key, direction: current.direction === "asc" ? "desc" : "asc" };
}

/** Sorts IPv4 numerically by octet, then port (when present); other forms (IPv6) as text. */
function addressKey(address: string): string {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?$/.exec(address);
  if (!match) return `1${address}`;
  const parts = match.slice(1, 5).map((part) => part.padStart(3, "0"));
  return `0${parts.join(".")}:${(match[5] ?? "").padStart(5, "0")}`;
}

function sortValue(peer: Peer, key: SortKey): number | string | null {
  switch (key) {
    case "address":
      return peer.address === null ? null : addressKey(peer.address);
    case "origin":
      // Compared part by part in `compareOrigin`, so unknown parts stay last.
      return null;
    case "distance":
      return peer.distanceFromSource;
    case "window":
      return peer.maxPiece;
    case "has":
      return peer.hasPercent;
    case "delivery":
      return peer.deliveryMs;
    case "downloadRate":
      return peer.downloadRate;
    case "uploadRate":
      return peer.uploadRate;
    case "downloaded":
      return peer.downloaded;
    case "uploaded":
      return peer.uploaded;
    case "connected":
      return peer.connectedMs;
  }
}

function compareValues(a: number | string, b: number | string): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/** Ordinal string order: `addressKey` pads every number, so this is numeric for IPv4. */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Orders by direction, then source. Within each part a known value comes before an unknown one
 * in both directions; only the order among known values follows `sign`.
 */
function compareOrigin(a: Peer, b: Peer, sign: number): number {
  for (const [va, vb] of [
    [a.direction, b.direction],
    [a.source, b.source],
  ] as const) {
    if (va === vb) continue;
    if (va === null) return 1;
    if (vb === null) return -1;
    return sign * va.localeCompare(vb);
  }
  return 0;
}

/**
 * Returns a sorted copy. Unknown values (`null`) always go last, whichever the direction; ties
 * fall back to bytes downloaded, then address, so rows do not jump between polls.
 */
export function sortPeers(peers: readonly Peer[], sort: PeerSort): Peer[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const tieBreak = (a: Peer, b: Peer) =>
    (b.downloaded ?? -1) - (a.downloaded ?? -1) ||
    compareText(
      a.address === null ? "~" : addressKey(a.address),
      b.address === null ? "~" : addressKey(b.address),
    );
  return [...peers].sort((a, b) => {
    if (sort.key === "origin") return compareOrigin(a, b, sign) || tieBreak(a, b);
    const va = sortValue(a, sort.key);
    const vb = sortValue(b, sort.key);
    if (va === null && vb === null) return tieBreak(a, b);
    if (va === null) return 1;
    if (vb === null) return -1;
    return sign * compareValues(va, vb) || tieBreak(a, b);
  });
}

export interface PeerFlag {
  /** Short code for the table. */
  code: string;
  /** Plain words for the cards and the tooltip. */
  label: string;
  tone?: "ok" | "muted";
}

/**
 * Choke and interest state both ways, as short flags in the spirit of BitTorrent clients:
 * `D` downloading (we are interested, the peer unchokes us), `d` interested but choked by the
 * peer, `U` uploading (the peer is interested, we unchoke it), `u` the peer is interested but
 * choked by us, `S` the broadcaster itself.
 */
export function peerFlags(peer: Peer): PeerFlag[] {
  const flags: PeerFlag[] = [];
  if (peer.seeder) flags.push({ code: "S", label: "broadcaster", tone: "ok" });
  // Without the peer's choke state, D and d cannot be told apart, so neither is shown.
  if (peer.amInterested && peer.peerChoking !== null) {
    flags.push(
      peer.peerChoking === false
        ? { code: "D", label: "downloading", tone: "ok" }
        : { code: "d", label: "choked by peer", tone: "muted" },
    );
  }
  if (peer.peerInterested) {
    flags.push(
      peer.amChoking === false
        ? { code: "U", label: "uploading", tone: "ok" }
        : { code: "u", label: "peer interested, choked by us", tone: "muted" },
    );
  }
  return flags;
}

export function formatPercent(value: number | null): string | null {
  return value === null ? null : `${value.toFixed(value >= 99.95 || value === 0 ? 0 : 1)}%`;
}

/** Milliseconds below a second, where `formatMs` would round the difference between peers away. */
export function formatDelivery(ms: number | null): string {
  return ms !== null && ms < 1000 ? `${Math.round(ms)} ms` : formatMs(ms);
}

/** `2 timeouts`; null when none or unknown, so only a peer that went silent stands out. */
export function formatTimeouts(peer: Peer): string | null {
  const count = peer.unansweredTimeouts;
  return count ? `${count} timeout${count === 1 ? "" : "s"}` : null;
}

export function formatClient(peer: Peer): string | null {
  if (peer.clientVersion === null && peer.clientPlatform === null) return null;
  const parts = [];
  if (peer.clientVersion !== null) parts.push(`v${peer.clientVersion}`);
  if (peer.clientPlatform !== null) parts.push(`platform ${peer.clientPlatform}`);
  return parts.join(" · ");
}

export function formatWindow(peer: Peer): string | null {
  if (peer.minPiece === null || peer.maxPiece === null) return null;
  return `${peer.minPiece}–${peer.maxPiece}`;
}
