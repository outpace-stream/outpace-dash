import { TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";

import { KillDialog } from "@/components/streams/KillDialog";
import { StreamCards } from "@/components/streams/StreamCards";
import { StreamDetail } from "@/components/streams/StreamDetail";
import { StreamsTable } from "@/components/streams/StreamsTable";
import { type Total, TotalsStrip } from "@/components/TotalsStrip";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { CastDialog, type CastSubject } from "@/features/cast/CastDialog";
import { type Engine, useEngines } from "@/lib/engines";
import { useEventFeed } from "@/lib/event-feed";
import { formatBytes, formatCount, formatRate } from "@/lib/format";
import { emptyHistory, pushSample, type TotalsHistory } from "@/lib/history";
import { rowKeyOf } from "@/lib/live-feed";
import { type EngineState, type StreamRow, useMonitor } from "@/lib/monitor";
import { useEngineScope } from "@/lib/scope";
import { StreamHistory, StreamHistoryContext, sampleFromStatus } from "@/lib/stream-history";
import { sortRows, useStreamSort } from "@/lib/stream-sort";
import { type MonitorTotals, streamName } from "@/lib/streams";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

export function monitorTotals(totals: MonitorTotals, history?: TotalsHistory): Total[] {
  return [
    {
      key: "download",
      label: "Download",
      value: totals.download === null ? null : formatRate(totals.download),
      sparkline: true,
      history: history?.download,
      phone: true,
    },
    {
      key: "upload",
      label: "Upload",
      value: totals.upload === null ? null : formatRate(totals.upload),
      sparkline: true,
      history: history?.upload,
      phone: true,
    },
    {
      key: "peers",
      label: "Peers",
      value: totals.peers === null ? null : formatCount(totals.peers),
      hint: totals.peersServed === null ? undefined : `${totals.peersServed} served`,
      phone: true,
    },
    {
      key: "sessions",
      label: "Sessions",
      value:
        totals.sessions === null
          ? null
          : totals.maxSessions === null
            ? formatCount(totals.sessions)
            : `${totals.sessions} / ${totals.maxSessions}`,
      hint: totals.sessions !== null && totals.maxSessions === null ? "no limit" : undefined,
      phone: true,
    },
    {
      key: "viewers",
      label: "Viewers",
      value: totals.viewers === null ? null : formatCount(totals.viewers),
    },
    {
      key: "memory",
      label: "Memory",
      value: totals.memory === null ? null : formatBytes(totals.memory),
    },
  ];
}

function EngineBanners({ engines }: { engines: EngineState[] }) {
  const failed = engines.filter((state) => state.error);
  if (failed.length === 0) return null;
  return (
    <div className="flex shrink-0 flex-col gap-2">
      {failed.map((state) => (
        <div
          key={state.engine.id}
          role="alert"
          data-engine-error={state.engine.id}
          className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0">
            <p className="font-medium break-words">{state.engine.name} is not answering</p>
            <p className="break-words text-muted-foreground">
              {state.error?.message}.{" "}
              {state.stale
                ? "Its last known streams are shown dimmed and are removed if the next check fails too; other engines keep updating."
                : "Its streams are missing from this view; other engines keep updating."}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function Notice({ title, description }: { title: string; description: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
    </Card>
  );
}

function Monitor({
  engines,
  scope,
  store,
}: {
  engines: Engine[];
  /** Engine id: the sparkline history key. */
  scope: string;
  store: Map<string, TotalsHistory>;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [killTarget, setKillTarget] = useState<StreamRow | null>(null);
  const [castSubject, setCastSubject] = useState<CastSubject | null>(null);
  const monitor = useMonitor(engines, selected);
  // Engines that report casting off get no Cast action; unknown (older engines) keeps it, and
  // the picker explains if the engine has no cast routes.
  const castOff = new Set(
    monitor.engines
      .filter((state) => state.summary?.cast === false)
      .map((state) => state.engine.id),
  );
  const canCast = (row: StreamRow) => !castOff.has(row.engine.id);
  const openCast = (row: StreamRow) =>
    setCastSubject({
      engineId: row.engine.id,
      engineName: row.engine.name,
      network: row.entry.network,
      id: row.entry.id,
      name: streamName(row.entry, row.status),
    });
  const [history, setHistory] = useState<TotalsHistory>(() => store.get(scope) ?? emptyHistory());
  const { download, upload } = monitor.totals;
  const { updatedAt } = monitor;
  useEffect(() => {
    // One sample per poll (pushSample skips answers from the same poll), kept per scope.
    if (updatedAt === 0) return;
    setHistory((current) => {
      const next = pushSample(current, { download, upload }, Date.now());
      if (next !== current) store.set(scope, next);
      return next;
    });
  }, [updatedAt, download, upload, scope, store]);

  // The viewer's column sort orders both the desktop table and the phone cards.
  const { sort, toggle: toggleSort } = useStreamSort();
  const rows = useMemo(() => sortRows(monitor.rows, sort), [monitor.rows, sort]);
  // Desktop keeps a stream selected: the chosen one while it runs, else the first in order.
  const selectedRow = rows.find((row) => row.entry.key === selected) ?? rows[0] ?? null;
  const selectedKey = selectedRow?.entry.key ?? null;

  // The selected stream's history for the Charts tab, sampled whichever tab is showing.
  const [streamHistory] = useState(() => new StreamHistory());
  const selectedStatus = selectedRow?.status;
  useEffect(() => {
    if (selectedKey === null) streamHistory.reset(null);
    else if (selectedStatus) streamHistory.push(selectedKey, sampleFromStatus(selectedStatus));
    else if (streamHistory.current !== selectedKey) streamHistory.reset(selectedKey);
  }, [streamHistory, selectedKey, selectedStatus]);
  // A restarted engine (its uptime went down) starts the history over.
  const selectedEngine = selectedRow?.engine.id ?? null;
  const uptime =
    monitor.engines.find((state) => state.engine.id === selectedEngine)?.summary?.uptimeSeconds ??
    null;
  const lastUptime = useRef<{ engine: string | null; uptime: number | null }>({
    engine: null,
    uptime: null,
  });
  useEffect(() => {
    const last = lastUptime.current;
    if (
      last.engine === selectedEngine &&
      last.uptime !== null &&
      uptime !== null &&
      uptime < last.uptime
    ) {
      streamHistory.reset(streamHistory.current);
    }
    lastUptime.current = { engine: selectedEngine, uptime };
  }, [streamHistory, selectedEngine, uptime]);
  // So does a new session of the same stream (not `hello` or `snapshot`: those repeat).
  const feed = useEventFeed();
  useEffect(() => {
    const restart = (message: { engine: string | null; data: unknown }) => {
      const data = message.data as { network?: unknown; id?: unknown } | null;
      if (!message.engine || typeof data?.network !== "string" || typeof data.id !== "string") {
        return;
      }
      const key = rowKeyOf(message.engine, `${data.network}:${data.id}`);
      if (key !== null && key === streamHistory.current) streamHistory.reset(key);
    };
    const stops = [feed.on("stream_started", restart), feed.on("stream_stopped", restart)];
    return () => {
      for (const stop of stops) stop();
    };
  }, [feed, streamHistory]);
  // The phone sheet shows only the stream that was tapped, never a fallback: once that stream
  // is gone the sheet closes instead of showing another stream's Kill button.
  const sheetRow = monitor.rows.find((row) => row.entry.key === selected) ?? null;
  const sheetGone = sheetOpen && sheetRow === null && !monitor.loading;
  useEffect(() => {
    // Without this the sheet would reopen if a stream with the same key came back later.
    if (sheetGone) setSheetOpen(false);
  }, [sheetGone]);

  let body: ReactNode;
  if (monitor.loading) {
    body = (
      <p role="status" className="py-6 text-center text-sm text-muted-foreground">
        Loading streams…
      </p>
    );
  } else if (monitor.rows.length === 0) {
    const allFailed = monitor.engines.every((state) => state.error);
    body = allFailed ? null : (
      <Notice
        title="No streams running"
        description="Streams appear here as soon as a viewer starts one on an engine in this view."
      />
    );
  } else {
    body = (
      <>
        <div className="xl:hidden">
          <StreamCards
            rows={rows}
            onOpen={(key) => {
              setSelected(key);
              setSheetOpen(true);
            }}
          />
        </div>
        {/*
          Desktop: the page fits the main area. The table pane has a fixed height (about 2/5 of
          the viewport, less on very short windows so the detail keeps room) and scrolls its rows;
          the selected stream's detail fills the rest and scrolls its own tab content.
        */}
        <div className="hidden min-h-0 flex-1 flex-col gap-3 xl:flex">
          <div className="flex h-[clamp(7rem,40dvh,calc(100dvh-26rem))] shrink-0 flex-col overflow-hidden rounded-xl border bg-card">
            <section
              aria-label="Streams table"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll region needs a tab stop for keyboard scrolling
              tabIndex={0}
              data-scroll="streams-table"
              className="min-h-0 flex-1 overflow-y-auto rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
            >
              <StreamsTable
                rows={rows}
                selectedKey={selectedKey}
                onSelect={setSelected}
                onKill={setKillTarget}
                onCast={openCast}
                canCast={canCast}
                sort={sort}
                onSort={toggleSort}
              />
            </section>
          </div>
          {selectedRow ? (
            <section
              aria-label="Stream detail"
              className="flex min-h-40 flex-1 flex-col overflow-hidden rounded-xl border bg-card p-4"
            >
              <StreamDetail
                row={selectedRow}
                onKill={() => setKillTarget(selectedRow)}
                onCast={canCast(selectedRow) ? () => openCast(selectedRow) : undefined}
                fill
              />
            </section>
          ) : null}
        </div>
        <Sheet open={sheetOpen && sheetRow !== null} onOpenChange={setSheetOpen}>
          <SheetContent
            side="bottom"
            className="max-h-[88dvh] gap-0 overflow-hidden rounded-t-2xl px-4 pt-5 pb-[calc(1rem+env(safe-area-inset-bottom))] xl:hidden"
          >
            <SheetTitle className="sr-only">Stream detail</SheetTitle>
            <SheetDescription className="sr-only">
              Status, viewers and actions for the selected stream.
            </SheetDescription>
            {sheetRow ? (
              // One scroller: the header and tabs stay put, only the tab's content scrolls.
              <div className="flex min-h-0 flex-auto flex-col pr-6">
                <StreamDetail
                  row={sheetRow}
                  onKill={() => setKillTarget(sheetRow)}
                  onCast={canCast(sheetRow) ? () => openCast(sheetRow) : undefined}
                  fill
                />
              </div>
            ) : null}
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <StreamHistoryContext.Provider value={streamHistory}>
      <TotalsStrip totals={monitorTotals(monitor.totals, history)} />
      <EngineBanners engines={monitor.engines} />
      {body}
      <KillDialog
        target={killTarget}
        onClose={() => setKillTarget(null)}
        onKilled={(row) => {
          if (row.entry.key === selected) setSheetOpen(false);
        }}
      />
      <CastDialog subject={castSubject} onClose={() => setCastSubject(null)} />
    </StreamHistoryContext.Provider>
  );
}

/** The Streams section: totals, the selected engine's streams, and the selected stream's detail. */
export function StreamsPage() {
  // Sparkline history per engine, kept while this page is open (bounded: one entry per engine).
  const historyStore = useRef(new Map<string, TotalsHistory>());
  const section = sectionFor("/streams");
  const engines = useEngines();
  const { engine } = useEngineScope();

  let content: ReactNode;
  if (engines.isPending) {
    content = (
      <>
        <TotalsStrip />
        <p role="status" className="py-6 text-center text-sm text-muted-foreground">
          Loading engines…
        </p>
      </>
    );
  } else if (engines.isError && !engines.data) {
    content = (
      <>
        <TotalsStrip />
        <Notice
          title="Engine list unavailable"
          description="The dashboard server did not answer. Streams appear once it is back."
        />
      </>
    );
  } else if (!engine) {
    content = (
      <>
        <TotalsStrip />
        <Notice
          title="No engines configured"
          description="Add an engine to the dashboard's config file to monitor its streams."
        />
      </>
    );
  } else {
    // Keyed by engine: switching engines starts that engine's own selection and history.
    content = (
      <Monitor key={engine.id} engines={[engine]} scope={engine.id} store={historyStore.current} />
    );
  }

  return (
    // On desktop the page fills the main area instead of growing it (see the split).
    <div className="flex min-w-0 flex-col gap-4 xl:min-h-0 xl:flex-1 xl:gap-3">
      <PageHeader section={section} />
      {content}
    </div>
  );
}
