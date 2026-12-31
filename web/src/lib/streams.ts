/**
 * Engine stream data: parsers for `GET /streams`, `GET /streams/{network}/{id}/status` and
 * `GET /engine`, the derived upload rate, and the totals across engines. Parsers are the single
 * place to adapt when an engine's shape changes: unknown fields are ignored and a missing or
 * mistyped field reads as `null`, never as a made-up zero.
 */

export interface Viewer {
  /** TCP peer of the request that opened the subscription; null when the engine has none. */
  address: string | null;
  /** Unix seconds when the subscription opened. */
  since: number | null;
}

export interface StreamMetadata {
  title: string | null;
  /** Descriptor's advertised bitrate, bits per second. */
  bitrate: number | null;
  categories: string[];
}

/** One entry of an engine's `GET /streams`. */
export interface StreamEntry {
  engineId: string;
  network: string;
  id: string;
  /** Unique across engines: `{engine}/{network}/{id}`. */
  key: string;
  clients: number;
  viewers: Viewer[];
  metadata: StreamMetadata;
}

export type Phase = "resolving" | "connecting" | "buffering" | "playing" | "failed" | "ended";

export interface Lag {
  head: number | null;
  requestHead: number | null;
  cursor: number | null;
  headPieces: number | null;
  requestPieces: number | null;
  headMs: number | null;
}

/** The engine's live window, in piece indexes. */
export interface LivePosition {
  /** Next piece taken for output. */
  pos: number | null;
  /** Trusted live head. */
  head: number | null;
  liveFirst: number | null;
  liveLast: number | null;
  bufferPieces: number | null;
  bufferComplete: boolean | null;
}

export interface Recovery {
  upstreamReconnects: number | null;
  staleTeardowns: number | null;
  /** Jumps past pieces no connected peer still had. */
  skippedEvictedGaps: number | null;
  /** Jumps after falling too far behind the live edge. Null from engines before v1.8.0. */
  skippedBehindLive: number | null;
  signatureRejects: number | null;
  activeUpstreams: number | null;
}

export interface StreamCushion {
  startup: { phase: string | null; reservoirMs: number | null; targetMs: number | null } | null;
  queuedMs: number | null;
  hlsRetainedMs: number | null;
}

/** `GET /streams/{network}/{id}/status`, for a running session or a start-attempt record. */
export interface StreamStatus {
  phase: Phase | null;
  /** Raw phase string, kept when it is one this dashboard does not know yet. */
  phaseRaw: string | null;
  error: { code: string; message: string } | null;
  reason: string | null;
  idleMs: number | null;
  stalled: boolean;
  clients: number;
  viewers: Viewer[];
  occupiedSessions: number | null;
  maxSessions: number | null;
  peers: number | null;
  peersServed: number | null;
  networkPath: string | null;
  /** Measured incoming media rate, bits per second. */
  bitrate: number | null;
  bufferMs: number | null;
  cushion?: StreamCushion | null;
  /** Bytes uploaded to peers since the session started. */
  uploaded: number | null;
  lag: Lag | null;
  livepos: LivePosition | null;
  recovery: Recovery | null;
  normalization: { state: string; failure: string | null } | null;
  metadata: StreamMetadata | null;
  resolution: { source: string | null; namespace: string | null; savedAgeS: number | null } | null;
  /** How the stream is watched (`ts`, `hls`, `timeshift`, `cast`); null when not reported. */
  outputs: string[] | null;
  /** Client time of this sample, milliseconds. */
  fetchedAt: number;
  /** Upload rate in bytes per second from the change of `uploaded` since the last sample. */
  uploadRate: number | null;
}

/** One kind of an engine's `traffic` totals: cumulative bytes and byte rates. */
export interface TrafficKind {
  downloaded: number | null;
  uploaded: number | null;
  /** Bytes per second; null until the engine's second read. */
  downloadRate: number | null;
  uploadRate: number | null;
}

/** `GET /engine` (and snapshot) `traffic`: media moved since startup, split by kind. */
export interface EngineTraffic {
  played: TrafficKind;
  seeding: TrafficKind;
  broadcast: TrafficKind;
  total: TrafficKind;
}

/** The parts of `GET /engine` the monitor uses. */
export interface EngineSummary {
  version: string | null;
  uptimeSeconds: number | null;
  activeSessions: number | null;
  viewers: number | null;
  occupiedSessions: number | null;
  /** Null means unlimited (or unknown). */
  maxSessions: number | null;
  /** jemalloc resident bytes; null under the system allocator. */
  memoryResident: number | null;
  /** `features.cast`: whether casting is on; null when the engine does not say. */
  cast: boolean | null;
  /** `features.broadcasts`: whether broadcasting is on; null when the engine does not say. */
  broadcasts: boolean | null;
  /** Traffic totals by kind; null from an engine that predates them. */
  traffic: EngineTraffic | null;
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

const PHASES: readonly Phase[] = [
  "resolving",
  "connecting",
  "buffering",
  "playing",
  "failed",
  "ended",
];

export function streamKey(engineId: string, network: string, id: string): string {
  return `${engineId}/${network}/${id}`;
}

function parseViewers(value: unknown): Viewer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const item = obj(entry);
    return item ? [{ address: str(item.address), since: num(item.since) }] : [];
  });
}

function parseMetadata(value: unknown): StreamMetadata | null {
  const item = obj(value);
  if (!item) return null;
  return {
    title: str(item.title),
    bitrate: num(item.bitrate),
    categories: Array.isArray(item.categories)
      ? item.categories.filter((c): c is string => typeof c === "string")
      : [],
  };
}

const EMPTY_METADATA: StreamMetadata = { title: null, bitrate: null, categories: [] };

/** Parses `GET /streams`; malformed entries are dropped. */
export function parseStreamList(body: unknown, engineId: string): StreamEntry[] {
  const streams = obj(body)?.streams;
  if (!Array.isArray(streams)) throw new Error("unexpected stream list response");
  const seen = new Set<string>();
  const entries: StreamEntry[] = [];
  for (const raw of streams) {
    const item = obj(raw);
    const network = str(item?.network);
    const id = str(item?.id);
    if (!item || !network || !id) continue;
    const key = streamKey(engineId, network, id);
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      engineId,
      network,
      id,
      key,
      clients: num(item.clients) ?? 0,
      viewers: parseViewers(item.client_list),
      metadata: parseMetadata(item.metadata) ?? EMPTY_METADATA,
    });
  }
  return entries;
}

function parseLag(value: unknown): Lag | null {
  const item = obj(value);
  if (!item) return null;
  return {
    head: num(item.head),
    requestHead: num(item.request_head),
    cursor: num(item.cursor),
    headPieces: num(item.head_pieces),
    requestPieces: num(item.request_pieces),
    headMs: num(item.head_ms),
  };
}

function parseLivePosition(value: unknown): LivePosition | null {
  const item = obj(value);
  if (!item) return null;
  return {
    pos: num(item.pos),
    head: num(item.head),
    liveFirst: num(item.live_first),
    liveLast: num(item.live_last),
    bufferPieces: num(item.buffer_pieces),
    bufferComplete: typeof item.buffer_complete === "boolean" ? item.buffer_complete : null,
  };
}

function parseRecovery(value: unknown): Recovery | null {
  const item = obj(value);
  if (!item) return null;
  return {
    upstreamReconnects: num(item.upstream_reconnects),
    staleTeardowns: num(item.stale_teardowns),
    skippedEvictedGaps: num(item.skipped_evicted_gaps),
    skippedBehindLive: num(item.skipped_behind_live),
    signatureRejects: num(item.signature_rejects),
    activeUpstreams: num(item.active_upstreams),
  };
}

/** Parses a status body. `fetchedAt` is the client time of the sample. */
export function parseStatus(body: unknown, fetchedAt: number): StreamStatus {
  const item = obj(body);
  if (!item) throw new Error("unexpected stream status response");
  const phaseRaw = str(item.phase);
  const phase = PHASES.find((p) => p === phaseRaw) ?? null;
  const error = obj(item.error);
  const normalization = obj(item.normalization);
  const resolution = obj(item.resolution);
  const cushion = obj(item.cushion);
  const startup = obj(cushion?.startup);
  return {
    phase,
    phaseRaw,
    error: error ? { code: str(error.code) ?? "unknown", message: str(error.message) ?? "" } : null,
    reason: str(item.reason),
    idleMs: num(item.idle_ms),
    stalled: item.stalled === true,
    clients: num(item.clients) ?? 0,
    viewers: parseViewers(item.client_list),
    occupiedSessions: num(item.occupied_sessions),
    maxSessions: num(item.max_sessions),
    peers: num(item.peers),
    peersServed: num(item.peers_served),
    networkPath: str(item.network_path),
    bitrate: num(item.bitrate),
    bufferMs: num(item.buffer_ms),
    ...(cushion && {
      cushion: {
        startup: startup && {
          phase: str(startup.phase),
          reservoirMs: num(startup.reservoir_ms),
          targetMs: num(startup.target_ms),
        },
        queuedMs: num(obj(cushion.reassembler)?.buffer_pieces_ms),
        hlsRetainedMs: num(obj(cushion.hls)?.retained_ms),
      },
    }),
    uploaded: num(item.uploaded),
    lag: parseLag(item.lag),
    livepos: parseLivePosition(item.livepos),
    recovery: parseRecovery(item.recovery),
    normalization: normalization
      ? { state: str(normalization.state) ?? "unknown", failure: str(normalization.failure) }
      : null,
    metadata: parseMetadata(item.metadata),
    resolution: resolution
      ? {
          source: str(resolution.source),
          namespace: str(resolution.namespace),
          savedAgeS: num(resolution.saved_age_s),
        }
      : null,
    outputs: Array.isArray(item.outputs)
      ? item.outputs.filter((o): o is string => typeof o === "string")
      : null,
    fetchedAt,
    uploadRate: null,
  };
}

/**
 * Engines report only the cumulative `uploaded` counter, so the upload rate is its change since
 * the previous sample. Null on the first sample, and when the counter went backwards (the
 * session restarted under the same id).
 */
export function withUploadRate(previous: StreamStatus | undefined, next: StreamStatus) {
  // First sample, or either sample without the counter (a start-attempt record has none):
  // there is no interval to measure over.
  if (!previous || previous.uploaded === null || next.uploaded === null) return next;
  const elapsed = (next.fetchedAt - previous.fetchedAt) / 1000;
  const delta = next.uploaded - previous.uploaded;
  // A clock step backwards (or two samples in the same millisecond) gives no usable interval;
  // a counter that went down means the session was replaced under the same id, so the old
  // sample is from a different session. Both read as unknown, and the next poll measures
  // from this sample. The previous sample is whatever the cache held, so after a hidden tab
  // or a failed poll the rate is the average over the longer gap, which is still correct.
  if (elapsed <= 0 || delta < 0) return next;
  return { ...next, uploadRate: delta / elapsed };
}

function parseTrafficKind(value: unknown): TrafficKind | null {
  const item = obj(value);
  if (!item) return null;
  return {
    downloaded: num(item.downloaded),
    uploaded: num(item.uploaded),
    downloadRate: num(item.download_rate),
    uploadRate: num(item.upload_rate),
  };
}

/** Parses a `traffic` object; null unless all four kinds are objects. */
export function parseTraffic(value: unknown): EngineTraffic | null {
  const item = obj(value);
  if (!item) return null;
  const played = parseTrafficKind(item.played);
  const seeding = parseTrafficKind(item.seeding);
  const broadcast = parseTrafficKind(item.broadcast);
  const total = parseTrafficKind(item.total);
  if (!played || !seeding || !broadcast || !total) return null;
  return { played, seeding, broadcast, total };
}

export function parseEngineSummary(body: unknown): EngineSummary {
  const item = obj(body);
  if (!item) throw new Error("unexpected engine summary response");
  const sessions = obj(item.sessions);
  const memory = obj(item.memory);
  const features = obj(item.features);
  return {
    version: str(item.version),
    uptimeSeconds: num(item.uptime_seconds),
    activeSessions: num(sessions?.active_sessions),
    viewers: num(sessions?.viewers),
    occupiedSessions: num(sessions?.occupied_sessions),
    maxSessions: num(sessions?.max_sessions),
    memoryResident: num(memory?.resident),
    cast: typeof features?.cast === "boolean" ? features.cast : null,
    broadcasts: typeof features?.broadcasts === "boolean" ? features.broadcasts : null,
    traffic: parseTraffic(item.traffic),
  };
}

/** Measured download rate in bytes per second (the status `bitrate` is bits per second). */
export function downloadRate(status: StreamStatus | null | undefined): number | null {
  return status?.bitrate == null ? null : status.bitrate / 8;
}

export interface MonitorTotals {
  download: number | null;
  upload: number | null;
  peers: number | null;
  peersServed: number | null;
  sessions: number | null;
  /** Summed admission limit; null when any engine is unlimited or unknown. */
  maxSessions: number | null;
  viewers: number | null;
  memory: number | null;
}

function sum(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

/**
 * Totals across the engines in scope. Rates and peers sum the per-stream statuses; sessions,
 * viewers and memory come from each engine's `/engine`, falling back to the stream lists for an
 * engine without that route. A value no engine reports stays null.
 */
export function computeTotals(
  engines: {
    summary: EngineSummary | null;
    streams: StreamEntry[] | null;
    statuses: (StreamStatus | null)[];
  }[],
): MonitorTotals {
  const statuses = engines.flatMap((e) => e.statuses).filter((s): s is StreamStatus => s !== null);
  const answered = engines.filter((e) => e.summary !== null || e.streams !== null);
  const sessions = answered.map(
    (e) => e.summary?.occupiedSessions ?? e.summary?.activeSessions ?? e.streams?.length ?? null,
  );
  const limits = answered.map((e) => e.summary?.maxSessions ?? null);
  const viewers = answered.map(
    (e) => e.summary?.viewers ?? (e.streams ? sum(e.streams.map((s) => s.clients)) : null),
  );
  return {
    download: sum(statuses.map(downloadRate)),
    upload: sum(statuses.map((s) => s.uploadRate)),
    peers: sum(statuses.map((s) => s.peers)),
    peersServed: sum(statuses.map((s) => s.peersServed)),
    sessions: sum(sessions),
    maxSessions: limits.length > 0 && limits.every((l) => l !== null) ? sum(limits) : null,
    viewers: answered.length === 0 ? null : (sum(viewers) ?? 0),
    memory: sum(answered.map((e) => e.summary?.memoryResident ?? null)),
  };
}

/** Pill for a stream's state. */
export interface StateBadge {
  label: string;
  tone: "ok" | "warn" | "bad" | "muted";
}

export function stateBadge(status: StreamStatus | null | undefined): StateBadge {
  if (!status) return { label: "Unknown", tone: "muted" };
  const norm = status.normalization?.state;
  switch (status.phase) {
    case "playing":
      if (status.stalled) return { label: "Stalled", tone: "warn" };
      if (norm === "recovering") return { label: "Recovering", tone: "warn" };
      if (norm === "failed") return { label: "Audio failed", tone: "bad" };
      return { label: "Playing", tone: "ok" };
    case "resolving":
    case "connecting":
    case "buffering":
      return { label: status.phase[0]?.toUpperCase() + status.phase.slice(1), tone: "muted" };
    case "failed":
      return { label: "Failed", tone: "bad" };
    case "ended":
      return { label: "Ended", tone: "muted" };
    default:
      return { label: status.phaseRaw ?? "Unknown", tone: "muted" };
  }
}

/** Name shown for a stream: its descriptor title, else a shortened id. */
export function streamName(entry: StreamEntry, status?: StreamStatus | null): string {
  return status?.metadata?.title ?? entry.metadata.title ?? shortId(entry.id);
}

/** A whole id in base58, as TVBus ids are; key names and broadcast names are not. */
const LONG_BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,}$/;

/**
 * `cid:0123…4567` style: long hex runs, and long base58 ids, keep their first and last four
 * characters.
 */
export function shortId(id: string): string {
  if (LONG_BASE58.test(id)) return `${id.slice(0, 4)}…${id.slice(-4)}`;
  return id.replace(/[0-9a-f]{16,}/gi, (hex) => `${hex.slice(0, 4)}…${hex.slice(-4)}`);
}
