/**
 * The Overview section's model: one activity list of played streams and broadcasts, and the
 * traffic KPIs. KPIs come from the engine's `traffic` totals when every engine in scope reports
 * them, else from the sum of the activity rows (labelled as such).
 */

import { rowBadge } from "@/components/streams/parts";
import type { Broadcast } from "@/lib/broadcasts";
import type { Engine } from "@/lib/engines";
import type { StreamRow } from "@/lib/monitor";
import {
  downloadRate,
  type EngineSummary,
  type MonitorTotals,
  type StateBadge,
  streamName,
} from "@/lib/streams";

export type ActivityKind = "played" | "broadcast";

export type ActivityRow =
  | { kind: "played"; key: string; engine: Engine; row: StreamRow }
  | {
      kind: "broadcast";
      key: string;
      engine: Engine;
      broadcast: Broadcast;
      /** The engine's last check failed: this row is its last known state. */
      stale: boolean;
    };

export const KIND_LABEL: Record<ActivityKind, string> = {
  played: "Played",
  broadcast: "Broadcast",
};

/**
 * A broadcast row's key. Stream keys are `{engine}/{network}/{id}`; this one starts with a
 * prefix and a separator no engine id plus network can produce.
 */
export function broadcastKey(engineId: string, name: string): string {
  return `broadcast:${engineId}:${name}`;
}

/**
 * A broadcast belongs in the activity list while a producer is attached or a peer is served;
 * an idle broadcast nobody fetches is management data, listed on the Broadcasts page only.
 */
export function isActiveBroadcast(broadcast: Broadcast): boolean {
  return broadcast.state !== "idle" || (broadcast.peers ?? 0) > 0;
}

/**
 * Played streams first in the engine's order, then each engine's active broadcasts by name.
 * `stale` marks an engine's broadcasts as its last known state (its last check failed).
 */
export function activityRows(
  streams: readonly StreamRow[],
  broadcasts: readonly { engine: Engine; broadcasts: readonly Broadcast[]; stale?: boolean }[],
): ActivityRow[] {
  const rows: ActivityRow[] = streams.map((row) => ({
    kind: "played",
    key: row.entry.key,
    engine: row.engine,
    row,
  }));
  for (const { engine, broadcasts: list, stale = false } of broadcasts) {
    for (const broadcast of list) {
      if (!isActiveBroadcast(broadcast)) continue;
      rows.push({
        kind: "broadcast",
        key: broadcastKey(engine.id, broadcast.name),
        engine,
        broadcast,
        stale,
      });
    }
  }
  return rows;
}

const SOURCE_BADGE: Record<string, StateBadge> = {
  connecting: { label: "Connecting", tone: "muted" },
  backoff: { label: "Retrying", tone: "warn" },
  blocked: { label: "Blocked", tone: "bad" },
  failed: { label: "Failed", tone: "bad" },
  stopping: { label: "Stopping", tone: "muted" },
};

/** A broadcast's state pill: a pull source that is not streaming wins over the producer state. */
export function broadcastBadge(broadcast: Broadcast): StateBadge {
  const source = broadcast.source;
  if (source && source.state !== "streaming") {
    return SOURCE_BADGE[source.state] ?? { label: source.state, tone: "muted" };
  }
  if (broadcast.state === "ingesting") return { label: "Ingesting", tone: "ok" };
  if (broadcast.state === "idle") return { label: "Idle", tone: "muted" };
  return { label: broadcast.state, tone: "muted" };
}

/** The row is its engine's last known state, shown dimmed and left out of the KPIs. */
export function activityStale(row: ActivityRow): boolean {
  return row.kind === "played" ? row.row.stale : row.stale;
}

/** Shared columns. A value that does not apply to the row's kind is null (shown blank). */
export function activityName(row: ActivityRow): string {
  return row.kind === "played" ? streamName(row.row.entry, row.row.status) : row.broadcast.name;
}

export function activityBadge(row: ActivityRow): StateBadge {
  return row.kind === "played" ? rowBadge(row.row) : broadcastBadge(row.broadcast);
}

/** In: swarm download for a played stream, producer ingest for a broadcast (bytes/s). */
export function activityIn(row: ActivityRow): number | null {
  return row.kind === "played" ? downloadRate(row.row.status) : row.broadcast.ingestRate;
}

/** Out: upload to peers (bytes/s). */
export function activityOut(row: ActivityRow): number | null {
  return row.kind === "played" ? (row.row.status?.uploadRate ?? null) : row.broadcast.uploadRate;
}

/** Upstream peers a played stream downloads from; a broadcast has none. */
export function activityUpstream(row: ActivityRow): number | null {
  return row.kind === "played" ? (row.row.status?.peers ?? null) : null;
}

/** Peers served: a played stream's `peers_served`, a broadcast's connected peers. */
export function activityServed(row: ActivityRow): number | null {
  return row.kind === "played" ? (row.row.status?.peersServed ?? null) : row.broadcast.peers;
}

export function activityViewers(row: ActivityRow): number | null {
  return row.kind === "played" ? row.row.entry.clients : null;
}

export interface OverviewTotals {
  /** `traffic`: the engine's own totals; `rows`: summed from the activity rows. */
  source: "traffic" | "rows";
  /** Bytes per second. */
  download: number | null;
  /** Played and seeding streams' swarm download. */
  swarm: number | null;
  /** Producers pushing into broadcasts. */
  ingest: number | null;
  upload: number | null;
  /** Played streams' uploads (reciprocal and seed store). */
  relay: number | null;
  /** Served from broadcasts. */
  broadcastOut: number | null;
  /** Support sources with no viewer. */
  seeding: number | null;
  upstreamPeers: number | null;
  servedPeers: number | null;
  sessions: number | null;
  maxSessions: number | null;
  viewers: number | null;
  memory: number | null;
}

function sum(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

/** `a + b`, null only when both are. */
function plus(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
}

/**
 * The KPIs. `monitor` has the stream-derived totals, sessions, viewers and memory; `summaries`
 * the engines' `/engine` answers (null when unknown); `broadcasts` every broadcast in scope,
 * idle ones included (their rates are null).
 */
export function overviewTotals(
  monitor: MonitorTotals,
  summaries: (EngineSummary | null)[],
  broadcasts: readonly Broadcast[],
): OverviewTotals {
  const servedPeers = plus(monitor.peersServed, sum(broadcasts.map((b) => b.peers)));
  const common = {
    upstreamPeers: monitor.peers,
    servedPeers,
    sessions: monitor.sessions,
    maxSessions: monitor.maxSessions,
    viewers: monitor.viewers,
    memory: monitor.memory,
  };
  const traffic = summaries.map((summary) => summary?.traffic ?? null);
  if (traffic.length > 0 && traffic.every((t) => t !== null)) {
    const kinds = traffic.filter((t) => t !== null);
    const rate = (pick: (t: (typeof kinds)[number]) => number | null) => sum(kinds.map(pick));
    return {
      source: "traffic",
      download: rate((t) => t.total.downloadRate),
      swarm: sum([rate((t) => t.played.downloadRate), rate((t) => t.seeding.downloadRate)]),
      ingest: rate((t) => t.broadcast.downloadRate),
      upload: rate((t) => t.total.uploadRate),
      relay: rate((t) => t.played.uploadRate),
      broadcastOut: rate((t) => t.broadcast.uploadRate),
      seeding: rate((t) => t.seeding.uploadRate),
      ...common,
    };
  }
  // Older engines: today's per-stream sums plus what each broadcast reports.
  const ingest = sum(broadcasts.map((b) => b.ingestRate));
  const broadcastOut = sum(broadcasts.map((b) => b.uploadRate));
  return {
    source: "rows",
    download: plus(monitor.download, ingest),
    swarm: monitor.download,
    ingest,
    upload: plus(monitor.upload, broadcastOut),
    relay: monitor.upload,
    broadcastOut,
    seeding: null,
    ...common,
  };
}
