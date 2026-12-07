import { lazy, Suspense } from "react";

import { CopyValue, SourceNote } from "@/components/broadcasts/parts";
import { ManageBroadcastLink } from "@/components/overview/ActivityTable";
import { StatePill } from "@/components/streams/parts";
import { FieldGroup, loadDetailTab, PANEL_FILL, TRIGGER } from "@/components/streams/StreamDetail";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type Broadcast, ingestLabel } from "@/lib/broadcasts";
import { formatBytes, formatCount, formatMs, formatRate, NONE } from "@/lib/format";
import { broadcastBadge } from "@/lib/overview";
import { cn } from "@/lib/utils";

// Loaded on first open, like the stream detail's Peers tab: the peer list (and its flags and
// country lookups) stays out of the Overview's main chunk.
const BroadcastPeersPanel = lazy(() =>
  loadDetailTab<{ engineId: string; broadcast: Broadcast }>("Served peers", () =>
    import("@/components/broadcasts/BroadcastPeers").then((module) => module.BroadcastPeersPanel),
  ),
);

const CATALOG_LABEL: Record<string, string> = {
  off: "off",
  pending: "pending",
  registered: "registered",
  disabled: "disabled (private peer mode)",
};

function Overview({ broadcast }: { broadcast: Broadcast }) {
  const source = broadcast.source;
  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <SourceNote source={source} />
      <div className="grid gap-x-6 gap-y-4 @xl:grid-cols-3">
        <FieldGroup
          title="Ingest"
          fields={[
            { label: "Producer", value: broadcast.ingest ? ingestLabel(broadcast.ingest) : "none" },
            {
              label: "Producer uptime",
              value: formatMs(broadcast.ingestingMs),
            },
            { label: "Ingest", value: formatRate(broadcast.ingestRate) },
            { label: "Ingested", value: formatBytes(broadcast.ingested) },
            {
              label: "Pull source",
              value: source ? source.state : NONE,
              tone:
                source && ["blocked", "failed"].includes(source.state)
                  ? "bad"
                  : source && ["backoff", "connecting"].includes(source.state)
                    ? "warn"
                    : undefined,
            },
          ]}
        />
        <FieldGroup
          title="Serving"
          fields={[
            { label: "Peers served", value: formatCount(broadcast.peers) },
            { label: "Upload", value: formatRate(broadcast.uploadRate) },
            { label: "Uploaded", value: formatBytes(broadcast.uploaded) },
          ]}
        />
        <FieldGroup
          title="Catalog"
          fields={[
            { label: "Registration", value: CATALOG_LABEL[broadcast.catalog] ?? broadcast.catalog },
            { label: "Key name", value: broadcast.keyName ?? NONE },
          ]}
        />
      </div>
      <section className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
          Content id
        </h3>
        <CopyValue value={broadcast.catalogContentId ?? broadcast.contentId} label="content id" />
      </section>
    </div>
  );
}

/**
 * The selected broadcast in the Overview: its ingest, producer and catalog, and the peers it is
 * served to. Managing it (sources, catalog, delete) stays on the Broadcasts page.
 */
export function BroadcastDetail({
  engineId,
  broadcast,
  fill = false,
}: {
  engineId: string;
  broadcast: Broadcast;
  /** Fills a parent of bounded height; only the active tab's content scrolls. */
  fill?: boolean;
}) {
  const panel = fill ? PANEL_FILL : undefined;
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", fill && "min-h-0 flex-auto")}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="truncate text-base font-semibold">{broadcast.name}</h2>
            <StatePill badge={broadcastBadge(broadcast)} className="shrink-0" />
          </div>
          <p className="truncate text-xs text-muted-foreground">Broadcast</p>
        </div>
        <ManageBroadcastLink name={broadcast.name} labels />
      </div>
      <Tabs defaultValue="overview" className={fill ? "min-h-0 flex-auto" : undefined}>
        <TabsList className="h-auto min-h-9 shrink-0 flex-wrap">
          <TabsTrigger className={TRIGGER} value="overview">
            Overview
          </TabsTrigger>
          <TabsTrigger className={TRIGGER} value="peers">
            Served peers
            {broadcast.peers !== null ? (
              <span className="text-xs text-muted-foreground tabular-nums">{broadcast.peers}</span>
            ) : null}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className={panel}>
          <Overview broadcast={broadcast} />
        </TabsContent>
        <TabsContent value="peers" className={panel}>
          <Suspense
            fallback={<p className="text-sm text-muted-foreground">Loading served peers…</p>}
          >
            <BroadcastPeersPanel engineId={engineId} broadcast={broadcast} />
          </Suspense>
        </TabsContent>
      </Tabs>
    </div>
  );
}
