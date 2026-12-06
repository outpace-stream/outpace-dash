/**
 * `GET /streams/{network}/{id}/log`: one stream's recent events, read incrementally with
 * `?since=<seq>` and kept in a bounded client-side list, newest first.
 */

/** Most entries kept in the browser; the engine keeps 200 per stream, so this spans restarts. */
export const LOG_LIMIT = 500;

export type LogCategory = "lifecycle" | "phase" | "stalls" | "reconnects" | "peers" | "other";

export const LOG_CATEGORIES: readonly LogCategory[] = [
  "lifecycle",
  "phase",
  "stalls",
  "reconnects",
  "peers",
  "other",
];

export const LOG_CATEGORY_LABELS: Record<LogCategory, string> = {
  lifecycle: "Start / stop",
  phase: "Phase",
  stalls: "Stalls",
  reconnects: "Reconnects",
  peers: "Peers",
  other: "Other",
};

export interface LogEntry {
  /** Engine-wide, increasing. */
  seq: number;
  /** Unix time in milliseconds; null when missing. */
  atMs: number | null;
  type: string;
  category: LogCategory;
  phase: string | null;
  previous: string | null;
  reason: string | null;
  error: { code: string | null; message: string | null } | null;
  idleMs: number | null;
  count: number | null;
  total: number | null;
  /** `ip:port`; null in private peer mode. */
  address: string | null;
  joined: number | null;
  dropped: number | null;
}

export interface LogPage {
  running: boolean;
  /** Entries one stream's log keeps on the engine (stream and peer events together). */
  capacity: number | null;
  lastSeq: number;
  truncated: boolean;
  /** Oldest first, as the engine sends them. */
  entries: LogEntry[];
}

export interface LogState {
  /** Newest first, at most `LOG_LIMIT`. */
  entries: LogEntry[];
  /** Pass as `since` next time. */
  lastSeq: number;
  running: boolean;
  /** The engine's per-stream capacity, from the latest page that reported one. */
  capacity: number | null;
  /** Seqs of entries before which the engine had already dropped some. */
  gaps: number[];
  /** Entries were dropped from the bottom of the list to keep it bounded. */
  trimmed: boolean;
}

type Json = Record<string, unknown>;

function obj(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function int(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function logCategory(type: string): LogCategory {
  switch (type) {
    case "stream_started":
    case "stream_stopped":
      return "lifecycle";
    case "stream_phase":
      return "phase";
    case "stream_stalled":
    case "stream_recovered":
      return "stalls";
    case "upstream_reconnect":
      return "reconnects";
    case "peer_joined":
    case "peer_dropped":
    case "peers_changed":
      return "peers";
    default:
      return "other";
  }
}

export function parseLogEntry(value: unknown): LogEntry | null {
  const entry = obj(value);
  const seq = int(entry?.seq);
  const type = str(entry?.type);
  if (!entry || seq === null || type === null) return null;
  const error = obj(entry.error);
  return {
    seq,
    atMs: int(entry.at_ms),
    type,
    category: logCategory(type),
    phase: str(entry.phase),
    previous: str(entry.previous),
    reason: str(entry.reason),
    error: error ? { code: str(error.code), message: str(error.message) } : null,
    idleMs: int(entry.idle_ms),
    count: int(entry.count),
    total: int(entry.total),
    address: str(entry.address),
    joined: int(entry.joined),
    dropped: int(entry.dropped),
  };
}

export function parseLogPage(body: unknown): LogPage {
  const page = obj(body);
  const entries = Array.isArray(page?.entries)
    ? page.entries.map(parseLogEntry).filter((entry): entry is LogEntry => entry !== null)
    : [];
  const newest = entries.reduce((max, entry) => Math.max(max, entry.seq), 0);
  return {
    running: page?.running === true,
    capacity: int(page?.capacity),
    lastSeq: Math.max(int(page?.last_seq) ?? 0, newest),
    truncated: page?.truncated === true,
    entries,
  };
}

/** The `?since=` to send after `state`: none before anything was read. */
export function logSearch(state: LogState | null | undefined): string {
  return state && state.lastSeq > 0 ? `?since=${state.lastSeq}` : "";
}

/**
 * Folds one page, read with `since` (0 for a full read), into the list. Engines seed seqs from
 * their start time in Unix microseconds, so after an engine restart every new seq is above an
 * old `since`: the new run's log is simply appended to what was read. Only when the engine's
 * clock was set back can a `since` lie above every seq it has handed out; the engine reads that
 * as 0 and sends its whole log, and a `last_seq` below `since`, or an entry at or below it,
 * means the list starts over. An empty page keeps the list.
 */
export function mergeLog(
  prev: LogState | null | undefined,
  page: LogPage,
  since: number,
): LogState {
  // An empty page carries no seq to compare. The log and the status record expire separately,
  // so a freed log must not wipe what was read (a stop reason).
  if (prev && page.entries.length === 0) {
    return { ...prev, running: page.running, capacity: page.capacity ?? prev.capacity };
  }
  const reset =
    !prev ||
    since === 0 ||
    page.lastSeq < since ||
    page.entries.some((entry) => entry.seq <= since);
  const base = reset ? [] : prev.entries;
  const known = new Set(base.map((entry) => entry.seq));
  const fresh = page.entries.filter((entry) => !known.has(entry.seq));
  const merged = [...fresh, ...base].sort((a, b) => b.seq - a.seq);
  const entries = merged.slice(0, LOG_LIMIT);
  let gaps = reset ? [] : prev.gaps;
  if (page.truncated && fresh.length > 0) {
    const oldest = fresh.reduce((min, entry) => Math.min(min, entry.seq), Number.POSITIVE_INFINITY);
    gaps = [...gaps, oldest];
  }
  const oldestKept = entries.at(-1)?.seq ?? Number.POSITIVE_INFINITY;
  return {
    entries,
    lastSeq: reset ? page.lastSeq : Math.max(prev.lastSeq, page.lastSeq),
    running: page.running,
    capacity: page.capacity ?? prev?.capacity ?? null,
    gaps: gaps.filter((seq) => seq >= oldestKept && entries.some((entry) => entry.seq === seq)),
    trimmed: merged.length > LOG_LIMIT || (!reset && prev.trimmed),
  };
}

export function filterLog(
  entries: readonly LogEntry[],
  hidden: ReadonlySet<LogCategory>,
): LogEntry[] {
  return hidden.size === 0 ? [...entries] : entries.filter((entry) => !hidden.has(entry.category));
}

const TYPE_LABELS: Record<string, string> = {
  stream_started: "Started",
  stream_stopped: "Stopped",
  stream_phase: "Phase",
  stream_stalled: "Stalled",
  stream_recovered: "Recovered",
  upstream_reconnect: "Reconnect",
  peer_joined: "Peer joined",
  peer_dropped: "Peer dropped",
  peers_changed: "Peers changed",
};

export function logTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type.replaceAll("_", " ");
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

/** The entry's payload in a few words. */
export function summarizeLogEntry(entry: LogEntry): string {
  switch (entry.type) {
    case "stream_started":
      return "Session started";
    case "stream_stopped": {
      const reason = entry.reason ? entry.reason.replaceAll("_", " ") : "unknown reason";
      const error = entry.error?.code
        ? `: ${entry.error.code}${entry.error.message ? ` (${entry.error.message})` : ""}`
        : "";
      return `Session removed, ${reason}${error}`;
    }
    case "stream_phase":
      return `${entry.previous ?? "unknown"} → ${entry.phase ?? "unknown"}`;
    case "stream_stalled":
      return entry.idleMs === null ? "No media" : `No media for ${seconds(entry.idleMs)}`;
    case "stream_recovered":
      return "Media flows again";
    case "upstream_reconnect": {
      const added = entry.count === null ? "Upstream rebuilt" : plural(entry.count, "reconnect");
      return entry.total === null ? added : `${added}, ${entry.total} in total`;
    }
    case "peer_joined":
    case "peer_dropped":
      return entry.address ?? "address hidden";
    case "peers_changed":
      return `${entry.joined ?? 0} joined, ${entry.dropped ?? 0} dropped`;
    default:
      return "";
  }
}

/** `12s ago`, clamped so an engine clock ahead of the browser never reads as the future. */
export function relativeTime(atMs: number, nowMs: number): string {
  const s = Math.max(0, Math.round((nowMs - atMs) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ${m % 60}m ago` : `${Math.floor(h / 24)}d ago`;
}
