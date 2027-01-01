import { type ComponentType, lazy, type ReactNode, Suspense } from "react";

import { formatLag, rowBadge, StatePill, StreamActions } from "@/components/streams/parts";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  formatBitrate,
  formatBytes,
  formatCount,
  formatMs,
  formatRate,
  formatSeconds,
  NONE,
} from "@/lib/format";
import type { StreamRow } from "@/lib/monitor";
import { downloadRate, type StreamStatus, streamName, type Viewer } from "@/lib/streams";
import { cn } from "@/lib/utils";

export interface Field {
  label: string;
  value: ReactNode;
  tone?: "warn" | "bad";
}

export function FieldGroup({
  title,
  fields,
  note,
}: {
  title: string;
  fields: Field[];
  /** Explains a value under the fields. Text rather than a tooltip, so it works on a phone. */
  note?: string;
}) {
  return (
    <section className="min-w-0">
      <h3 className="mb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h3>
      {/* Labels keep at least 7rem; long values truncate (with a title) instead of squeezing them. */}
      <dl className="grid grid-cols-[minmax(7rem,1fr)_minmax(0,auto)] gap-x-3 gap-y-0.5 text-sm">
        {fields.map((field) => (
          <div key={field.label} className="contents">
            <dt className="min-w-0 break-words text-muted-foreground">{field.label}</dt>
            <dd
              title={typeof field.value === "string" ? field.value : undefined}
              className={cn(
                "min-w-0 truncate text-right tabular-nums",
                field.tone === "warn" && "text-warning",
                field.tone === "bad" && "text-destructive",
              )}
            >
              {field.value}
            </dd>
          </div>
        ))}
      </dl>
      {note ? <p className="mt-1.5 text-xs text-muted-foreground">{note}</p> : null}
    </section>
  );
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function Overview({ row }: { row: StreamRow }) {
  const status: StreamStatus | null = row.status ?? null;
  if (row.status === null) {
    return <p className="text-sm text-muted-foreground">This stream has ended.</p>;
  }
  if (!status) {
    return (
      <p className="text-sm text-muted-foreground">
        {row.statusError ? `Status unavailable: ${row.statusError.message}` : "Loading status…"}
      </p>
    );
  }
  const lag = status.lag;
  const recovery = status.recovery;
  const metadata = status.metadata ?? row.entry.metadata;
  const failure = status.error;
  return (
    // Columns follow the panel's width (not the window's), so the sheet and the split both fit.
    <div className="@container flex min-w-0 flex-col gap-3">
      {failure ? (
        <div
          data-testid="stream-failure"
          data-notice="bad"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
        >
          <p className="font-medium text-destructive">
            Start failed: <code className="font-mono">{failure.code}</code>
          </p>
          {failure.message ? (
            <p className="break-words text-muted-foreground">{failure.message}</p>
          ) : null}
        </div>
      ) : null}
      <div className="grid gap-x-6 gap-y-4 @xl:grid-cols-2 @4xl:grid-cols-4">
        <FieldGroup
          title="Session"
          fields={[
            { label: "Phase", value: status.phaseRaw ?? NONE },
            {
              label: "Failure",
              // The code only; the full message is in the callout above the groups.
              value: failure ? <code className="font-mono">{failure.code}</code> : NONE,
              tone: failure ? "bad" : undefined,
            },
            { label: "End reason", value: status.reason ?? NONE },
            {
              label: "Stalled",
              value: yesNo(status.stalled),
              tone: status.stalled ? "warn" : undefined,
            },
            { label: "Output idle", value: formatMs(status.idleMs) },
            {
              label: "Engine sessions",
              value:
                status.occupiedSessions === null
                  ? NONE
                  : `${status.occupiedSessions} / ${status.maxSessions ?? "unlimited"}`,
            },
          ]}
        />
        <FieldGroup
          title="Transfer"
          fields={[
            { label: "Peers", value: formatCount(status.peers) },
            { label: "Peers served", value: formatCount(status.peersServed) },
            { label: "Download", value: formatRate(downloadRate(status)) },
            { label: "Upload", value: formatRate(status.uploadRate) },
            { label: "Uploaded", value: formatBytes(status.uploaded) },
            { label: "Network path", value: status.networkPath ?? NONE },
            {
              label: "Outputs",
              value:
                status.outputs === null
                  ? NONE
                  : status.outputs.length === 0
                    ? "none"
                    : status.outputs.join(", "),
            },
          ]}
        />
        <FieldGroup
          title="Playback"
          fields={[
            { label: "Measured rate", value: formatBitrate(status.bitrate) },
            { label: "Advertised bitrate", value: formatBitrate(metadata.bitrate) },
            { label: "Buffer", value: formatMs(status.bufferMs) },
            { label: "Behind live", value: formatLag(lag) },
            {
              label: "Cursor / head",
              value:
                status.livepos?.pos == null
                  ? NONE
                  : `${status.livepos.pos} / ${formatCount(status.livepos.head)}`,
            },
            {
              label: "Live window",
              value:
                status.livepos?.liveFirst == null || status.livepos.liveLast == null
                  ? NONE
                  : `${status.livepos.liveFirst}–${status.livepos.liveLast}`,
            },
            {
              label: "Buffered pieces",
              value:
                status.livepos?.bufferPieces == null
                  ? NONE
                  : `${status.livepos.bufferPieces}${status.livepos.bufferComplete === false ? " (measuring)" : ""}`,
            },
            {
              label: "Lag, head / request",
              value:
                lag?.headPieces == null
                  ? NONE
                  : `${lag.headPieces} / ${formatCount(lag.requestPieces)} pc`,
            },
            {
              label: "Audio normalization",
              value: status.normalization
                ? `${status.normalization.state}${status.normalization.failure ? ` (${status.normalization.failure})` : ""}`
                : "not active",
              tone:
                status.normalization?.state === "failed"
                  ? "bad"
                  : status.normalization?.state === "recovering"
                    ? "warn"
                    : undefined,
            },
          ]}
        />
        <FieldGroup
          title="Recovery & source"
          note={
            recovery?.skippedBehindLive
              ? "Late skips: playback fell too far behind live and jumped forward. If this keeps rising, pieces may be arriving too slowly: check the delivery times in Peers."
              : undefined
          }
          fields={[
            {
              label: "Reconnects",
              value: formatCount(recovery?.upstreamReconnects ?? null),
            },
            { label: "Stale teardowns", value: formatCount(recovery?.staleTeardowns ?? null) },
            {
              label: "Evicted gaps",
              value: formatCount(recovery?.skippedEvictedGaps ?? null),
            },
            {
              label: "Late skips",
              value: formatCount(recovery?.skippedBehindLive ?? null),
            },
            { label: "Signature rejects", value: formatCount(recovery?.signatureRejects ?? null) },
            { label: "Upstreams", value: formatCount(recovery?.activeUpstreams ?? null) },
            {
              label: "Resolved by",
              value: status.resolution?.source
                ? `${status.resolution.source}${status.resolution.namespace ? ` · ${status.resolution.namespace}` : ""}${
                    status.resolution.savedAgeS !== null
                      ? ` · saved copy, ${formatSeconds(status.resolution.savedAgeS)} old`
                      : ""
                  }`
                : NONE,
              tone: status.resolution?.savedAgeS != null ? "warn" : undefined,
            },
            {
              label: "Categories",
              value: metadata.categories.length > 0 ? metadata.categories.join(", ") : NONE,
            },
          ]}
        />
      </div>
    </div>
  );
}

type DetailTabComponent = ComponentType<{ row: StreamRow }>;

function ChunkFailed({ label }: { label: string }) {
  return (
    <p role="alert" className="text-sm text-muted-foreground">
      {label} unavailable: reload the page.
    </p>
  );
}

/**
 * Loads a detail tab's chunk. A failed load (the dashboard was upgraded and the old chunk is
 * gone, or the network dropped) renders a notice in the tab instead of rejecting into the
 * route's error page, which would replace the whole Overview.
 */
export function loadDetailTab<Props = { row: StreamRow }>(
  label: string,
  load: () => Promise<ComponentType<Props>>,
): Promise<{ default: ComponentType<Props> }> {
  return load().then(
    (component) => ({ default: component }),
    () => ({ default: () => <ChunkFailed label={label} /> }),
  );
}

export function loadPeersTab(
  load: () => Promise<{ PeersTab: DetailTabComponent }> = () =>
    import("@/components/streams/PeersTab"),
): Promise<{ default: DetailTabComponent }> {
  return loadDetailTab("Peers", () => load().then((module) => module.PeersTab));
}

// Loaded on first open, so the monitor's main chunk does not carry the detail tabs.
const PeersTab = lazy(() => loadPeersTab());
const PiecesTab = lazy(() =>
  loadDetailTab("Pieces", () =>
    import("@/components/streams/PiecesTab").then((module) => module.PiecesTab),
  ),
);
const LogTab = lazy(() =>
  loadDetailTab("Log", () => import("@/components/streams/LogTab").then((module) => module.LogTab)),
);

/** A tab panel that scrolls inside a filled detail; the inset ring shows keyboard focus. */
export const PANEL_FILL =
  "min-h-0 flex-auto overflow-y-auto rounded-md focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset";

/** Tab triggers: tighter below `sm`, and a fixed height so a wrapped row stays even. */
export const TRIGGER = "h-7 px-1.5 text-[13px] sm:px-3 sm:text-sm";

function Loading({ what }: { what: string }) {
  return <p className="text-sm text-muted-foreground">Loading {what}…</p>;
}

const ChartsTab = lazy(() =>
  loadDetailTab("Charts", () =>
    import("@/components/streams/ChartsTab").then((module) => module.ChartsTab),
  ),
);

function since(viewer: Viewer, now: number): { relative: string; absolute: string | undefined } {
  if (viewer.since === null) return { relative: NONE, absolute: undefined };
  return {
    relative: `${formatSeconds(now / 1000 - viewer.since)} ago`,
    absolute: new Date(viewer.since * 1000).toLocaleString(),
  };
}

function Viewers({ row }: { row: StreamRow }) {
  const viewers = row.status?.viewers ?? row.entry.viewers;
  const count = row.status?.clients ?? row.entry.clients;
  const now = row.status?.fetchedAt ?? Date.now();
  const own = row.engine.dashboardAddress;
  if (count === 0) {
    return <p className="text-sm text-muted-foreground">No viewers are attached to this stream.</p>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ul aria-label="Viewers" className="flex min-w-0 flex-col divide-y">
        {viewers.map((viewer, index) => {
          const time = since(viewer, now);
          return (
            <li
              // The engine lists subscriptions oldest first; address and time can repeat.
              // biome-ignore lint/suspicious/noArrayIndexKey: entries have no identity of their own
              key={index}
              className="flex min-w-0 items-center justify-between gap-3 py-2 text-sm"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 truncate font-mono">
                  {viewer.address ?? "unknown address"}
                </span>
                {own !== null && viewer.address === own ? (
                  <span
                    data-own-viewer
                    className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary"
                    title="Playing through this dashboard (the engine sees the dashboard server's address)"
                  >
                    this dashboard
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground" title={time.absolute}>
                {time.relative}
              </span>
            </li>
          );
        })}
      </ul>
      {count > viewers.length ? (
        <p className="text-xs text-muted-foreground">
          Showing the {viewers.length} oldest of {count} viewers (the engine lists at most 64).
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Addresses are the TCP peers the engine sees.{" "}
        {own !== null
          ? `Viewers playing through this dashboard show its address (${own}) and are marked.`
          : "Viewers playing through this dashboard show the dashboard server's address."}
      </p>
    </div>
  );
}

/** Selected stream: header with actions, then the Overview, Viewers, Peers, Charts, Pieces and Log tabs. */
export function StreamDetail({
  row,
  onKill,
  onCast,
  headerActions = true,
  fill = false,
}: {
  row: StreamRow;
  onKill: () => void;
  /** Opens the cast picker; left out when the engine reports casting off. */
  onCast?: () => void;
  headerActions?: boolean;
  /**
   * Fills a parent of bounded height: the header and tab row stay put and only the active tab's
   * content scrolls (the tab panel is focusable and labelled by its tab).
   */
  fill?: boolean;
}) {
  const name = streamName(row.entry, row.status);
  const panel = fill ? PANEL_FILL : undefined;
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", fill && "min-h-0 flex-auto")}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-base font-semibold">{name}</h2>
            <StatePill badge={rowBadge(row)} className="shrink-0" />
          </div>
          <p className="truncate font-mono text-xs text-muted-foreground" title={row.entry.id}>
            {row.entry.network} · {row.entry.id}
          </p>
        </div>
        {headerActions ? (
          <StreamActions name={name} stream={row.entry} onKill={onKill} onCast={onCast} labels />
        ) : null}
      </div>
      <Tabs defaultValue="overview" className={fill ? "min-h-0 flex-auto" : undefined}>
        {/* Five tabs do not fit a phone sheet in one row at full padding: tighter, then wrap. */}
        <TabsList className="h-auto min-h-9 shrink-0 flex-wrap">
          <TabsTrigger className={TRIGGER} value="overview">
            Overview
          </TabsTrigger>
          <TabsTrigger className={TRIGGER} value="viewers">
            Viewers
            <span className="text-xs text-muted-foreground tabular-nums">
              {row.status?.clients ?? row.entry.clients}
            </span>
          </TabsTrigger>
          <TabsTrigger className={TRIGGER} value="peers">
            Peers
          </TabsTrigger>
          <TabsTrigger className={TRIGGER} value="charts">
            Charts
          </TabsTrigger>
          <TabsTrigger className={TRIGGER} value="pieces">
            Pieces
          </TabsTrigger>
          <TabsTrigger className={TRIGGER} value="log">
            Log
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className={panel}>
          <Overview row={row} />
        </TabsContent>
        <TabsContent value="viewers" className={panel}>
          <Viewers row={row} />
        </TabsContent>
        <TabsContent value="peers" className={panel}>
          <Suspense fallback={<Loading what="peers" />}>
            <PeersTab row={row} />
          </Suspense>
        </TabsContent>
        <TabsContent value="charts" className={panel}>
          <Suspense fallback={<Loading what="charts" />}>
            <ChartsTab row={row} />
          </Suspense>
        </TabsContent>
        <TabsContent value="pieces" className={panel}>
          <Suspense fallback={<Loading what="pieces" />}>
            <PiecesTab row={row} />
          </Suspense>
        </TabsContent>
        <TabsContent value="log" className={panel}>
          <Suspense fallback={<Loading what="log" />}>
            <LogTab row={row} />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  );
}
