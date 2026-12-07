import { TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useBroadcasts } from "@/components/broadcasts/queries";
import { ActivityCards } from "@/components/overview/ActivityCards";
import { ActivityTable } from "@/components/overview/ActivityTable";
import { BroadcastDetail } from "@/components/overview/BroadcastDetail";
import { KillDialog } from "@/components/streams/KillDialog";
import { StreamDetail } from "@/components/streams/StreamDetail";
import { type Total, TotalsStrip } from "@/components/TotalsStrip";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { CastDialog, type CastSubject } from "@/features/cast/CastDialog";
import type { Broadcast } from "@/lib/broadcasts";
import { type Engine, useEngines } from "@/lib/engines";
import { useEventFeed } from "@/lib/event-feed";
import { formatBytes, formatCount, formatRate } from "@/lib/format";
import { emptyHistory, pushSample, SAMPLE_INTERVAL_MS, type TotalsHistory } from "@/lib/history";
import { rowKeyOf } from "@/lib/live-feed";
import { DROP_AFTER_FAILURES, type EngineState, type StreamRow, useMonitor } from "@/lib/monitor";
import {
  type ActivityKind,
  type ActivityRow,
  activityRows,
  KIND_LABEL,
  type OverviewTotals,
  overviewTotals,
} from "@/lib/overview";
import { useEngineScope } from "@/lib/scope";
import { readPreference, writePreference } from "@/lib/storage";
import { StreamHistory, StreamHistoryContext, sampleFromStatus } from "@/lib/stream-history";
import { sortRows, useStreamSort } from "@/lib/stream-sort";
import { streamName } from "@/lib/streams";
import { cn } from "@/lib/utils";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

const FALLBACK_TITLE =
  "This engine does not report traffic totals: the value is the sum of the activity rows below.";

/** `["swarm 1.2 MB/s", "ingest 0 B/s"]`, leaving out parts nobody reports. */
function split(parts: [string, number | null][]): string[] {
  return parts
    .filter(([, value]) => value !== null)
    .map(([label, value]) => `${label} ${formatRate(value)}`);
}

/** The KPI tiles: rates from the engine's traffic totals, or summed rows labelled as such. */
export function overviewKpis(totals: OverviewTotals, history?: TotalsHistory): Total[] {
  const summed = totals.source === "rows";
  return [
    {
      key: "download",
      label: "Download",
      value: totals.download === null ? null : formatRate(totals.download),
      hint: summed ? "sum of rows" : undefined,
      title: summed ? FALLBACK_TITLE : "Swarm download plus broadcast ingest",
      detail: split([
        ["swarm", totals.swarm],
        ["ingest", totals.ingest],
      ]),
      wide: true,
      sparkline: true,
      history: history?.download,
      phone: true,
    },
    {
      key: "upload",
      label: "Upload",
      value: totals.upload === null ? null : formatRate(totals.upload),
      hint: summed ? "sum of rows" : undefined,
      title: summed ? FALLBACK_TITLE : "Uploads to peers by played streams, broadcasts and seeding",
      detail: split([
        ["relay", totals.relay],
        ["broadcast", totals.broadcastOut],
        ["seeding", totals.seeding],
      ]),
      wide: true,
      sparkline: true,
      history: history?.upload,
      phone: true,
    },
    {
      key: "peers",
      label: "Peers",
      value: totals.upstreamPeers === null ? null : formatCount(totals.upstreamPeers),
      hint: totals.servedPeers === null ? undefined : `${totals.servedPeers} served`,
      title:
        "Upstream peers played streams download from, and peers served by streams and broadcasts",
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

const NO_BROADCASTS: readonly Broadcast[] = [];

export const KIND_FILTER_KEY = "outpace-dash:overview-kind";

type KindFilter = "all" | ActivityKind;

function readKindFilter(): KindFilter {
  const saved = readPreference(KIND_FILTER_KEY);
  return saved === "played" || saved === "broadcast" ? saved : "all";
}

/** Kind filter chips: toggle buttons that wrap on narrow screens. */
function KindChips({
  value,
  counts,
  onChange,
}: {
  value: KindFilter;
  counts: Record<KindFilter, number>;
  onChange: (value: KindFilter) => void;
}) {
  const chips: { id: KindFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "played", label: KIND_LABEL.played },
    { id: "broadcast", label: `${KIND_LABEL.broadcast}s` },
  ];
  return (
    <fieldset aria-label="Filter by kind" className="flex shrink-0 flex-wrap gap-1.5">
      {chips.map((chip) => {
        const active = value === chip.id;
        return (
          <button
            key={chip.id}
            type="button"
            aria-pressed={active}
            data-kind-filter={chip.id}
            onClick={() => onChange(chip.id)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-xs font-medium outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring",
              active
                ? "border-primary/50 bg-primary/10 text-foreground"
                : "bg-card text-muted-foreground",
            )}
          >
            {chip.label}
            <span className="tabular-nums text-muted-foreground">{counts[chip.id]}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

function Monitor({
  engine,
  store,
  chipSlot,
}: {
  engine: Engine;
  /** Sparkline history per engine id. */
  store: Map<string, TotalsHistory>;
  /** Where the kind filter goes: beside the page header, so the split keeps its height. */
  chipSlot: HTMLElement | null;
}) {
  const scope = engine.id;
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [killTarget, setKillTarget] = useState<StreamRow | null>(null);
  const [castSubject, setCastSubject] = useState<CastSubject | null>(null);
  const [kind, setKindState] = useState<KindFilter>(readKindFilter);
  const setKind = (next: KindFilter) => {
    writePreference(KIND_FILTER_KEY, next === "all" ? null : next);
    setKindState(next);
  };
  const engines = useMemo(() => [engine], [engine]);
  const monitor = useMonitor(engines, selected);
  const state = monitor.engines[0];
  const summary = state?.summary ?? null;
  // Broadcasts are not on the event feed: polled every 5 s (shared with the Broadcasts page)
  // once `/engine` has answered, and not at all on an engine with broadcasting off; an engine
  // too old to list them answers 404 once and is not asked again. While the engine
  // fails its list checks the poll pauses and TanStack keeps the last answer: like played rows,
  // those broadcasts are shown stale after one failure and dropped after DROP_AFTER_FAILURES.
  const failing = Boolean(state?.error);
  const broadcastsQuery = useBroadcasts(
    engine.id,
    state?.summaryPending === false && summary?.broadcasts !== false && !failing,
  );
  const broadcasts: readonly Broadcast[] =
    summary?.broadcasts !== false &&
    broadcastsQuery.data?.kind === "ok" &&
    (state?.failures ?? 0) < DROP_AFTER_FAILURES
      ? broadcastsQuery.data.broadcasts
      : NO_BROADCASTS;
  // Stale broadcasts never count toward the KPIs.
  const freshBroadcasts = failing ? NO_BROADCASTS : broadcasts;
  const activity = useMemo(
    () => activityRows(monitor.rows, [{ engine, broadcasts, stale: failing }]),
    [monitor.rows, engine, broadcasts, failing],
  );
  const banners = useMemo(
    () =>
      monitor.engines.map((item) =>
        failing && !item.stale && activity.some((row) => row.kind === "broadcast")
          ? { ...item, stale: true }
          : item,
      ),
    [monitor.engines, failing, activity],
  );
  const counts: Record<KindFilter, number> = {
    all: activity.length,
    played: activity.filter((row) => row.kind === "played").length,
    broadcast: activity.filter((row) => row.kind === "broadcast").length,
  };

  // Engines that report casting off get no Cast action; unknown (older engines) keeps it, and
  // the picker explains if the engine has no cast routes.
  const canCast = () => summary?.cast !== false;
  const openCast = (row: StreamRow) =>
    setCastSubject({
      engineId: row.engine.id,
      engineName: row.engine.name,
      network: row.entry.network,
      id: row.entry.id,
      name: streamName(row.entry, row.status),
    });

  // A failing engine's last summary is old too: its traffic totals would freeze the tiles.
  const totals = overviewTotals(monitor.totals, [failing ? null : summary], freshBroadcasts);
  const [history, setHistory] = useState<TotalsHistory>(() => store.get(scope) ?? emptyHistory());
  const { download, upload } = totals;
  // Sampled on a fixed 3 s clock once the monitor has answered, not on every answer: polls,
  // broadcast polls and feed messages arrive at uneven times. Kept per scope.
  const started = monitor.updatedAt !== 0;
  const latest = useRef({ download, upload });
  latest.current = { download, upload };
  useEffect(() => {
    if (!started) return;
    const sample = () =>
      setHistory((current) => {
        const next = pushSample(current, latest.current);
        store.set(scope, next);
        return next;
      });
    sample();
    const timer = window.setInterval(sample, SAMPLE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [started, scope, store]);

  // The viewer's column sort orders both the desktop table and the phone cards.
  const { sort, toggle: toggleSort } = useStreamSort();
  const rows = useMemo(
    () => sortRows(kind === "all" ? activity : activity.filter((row) => row.kind === kind), sort),
    [activity, kind, sort],
  );
  // Desktop keeps a row selected: the chosen one while it is shown, else the first in order.
  const selectedRow: ActivityRow | null =
    rows.find((row) => row.key === selected) ?? rows[0] ?? null;
  const selectedKey = selectedRow?.key ?? null;
  const selectedStream = selectedRow?.kind === "played" ? selectedRow.row : null;

  // The selected stream's history for the Charts tab, sampled whichever tab is showing.
  const [streamHistory] = useState(() => new StreamHistory());
  const streamKey = selectedStream?.entry.key ?? null;
  const selectedStatus = selectedStream?.status;
  useEffect(() => {
    if (streamKey === null) streamHistory.reset(null);
    else if (selectedStatus) streamHistory.push(streamKey, sampleFromStatus(selectedStatus));
    else if (streamHistory.current !== streamKey) streamHistory.reset(streamKey);
  }, [streamHistory, streamKey, selectedStatus]);
  // A restarted engine (its uptime went down) starts the history over.
  const uptime = summary?.uptimeSeconds ?? null;
  const lastUptime = useRef<number | null>(null);
  useEffect(() => {
    const last = lastUptime.current;
    if (last !== null && uptime !== null && uptime < last) {
      streamHistory.reset(streamHistory.current);
    }
    lastUptime.current = uptime;
  }, [streamHistory, uptime]);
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
  // The phone sheet shows only the row that was tapped, never a fallback: once that row is
  // gone the sheet closes instead of showing another stream's Kill button.
  const sheetRow = activity.find((row) => row.key === selected) ?? null;
  const sheetGone = sheetOpen && sheetRow === null && !monitor.loading;
  useEffect(() => {
    // Without this the sheet would reopen if a row with the same key came back later.
    if (sheetGone) setSheetOpen(false);
  }, [sheetGone]);

  const detail = (row: ActivityRow) =>
    row.kind === "played" ? (
      <StreamDetail
        row={row.row}
        onKill={() => setKillTarget(row.row)}
        onCast={canCast() ? () => openCast(row.row) : undefined}
        fill
      />
    ) : (
      <BroadcastDetail engineId={row.engine.id} broadcast={row.broadcast} fill />
    );

  let body: ReactNode;
  if (monitor.loading) {
    body = (
      <p role="status" className="py-6 text-center text-sm text-muted-foreground">
        Loading activity…
      </p>
    );
  } else if (activity.length === 0) {
    const allFailed = monitor.engines.every((item) => item.error);
    body = allFailed ? null : (
      <Notice
        title="Nothing active"
        description="Streams appear here as soon as a viewer starts one on this engine, and broadcasts while a producer pushes or peers fetch them."
      />
    );
  } else {
    const empty =
      rows.length === 0 ? (
        <p role="status" className="py-6 text-center text-sm text-muted-foreground">
          {kind === "broadcast" ? "No active broadcasts." : "No played streams."}
        </p>
      ) : null;
    body = (
      <>
        <div className="xl:hidden">
          {empty ?? (
            <ActivityCards
              rows={rows}
              onOpen={(key) => {
                setSelected(key);
                setSheetOpen(true);
              }}
            />
          )}
        </div>
        {/*
          Desktop: the page fits the main area. The table pane has a fixed height (about 2/5 of
          the viewport, less on very short windows so the detail keeps room) and scrolls its rows;
          the selected row's detail fills the rest and scrolls its own tab content.
        */}
        <div className="hidden min-h-0 flex-1 flex-col gap-3 xl:flex">
          <div className="flex h-[clamp(7rem,40dvh,calc(100dvh-28rem))] shrink-0 flex-col overflow-hidden rounded-xl border bg-card">
            <section
              aria-label="Activity table"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll region needs a tab stop for keyboard scrolling
              tabIndex={0}
              data-scroll="activity-table"
              className="min-h-0 flex-1 overflow-y-auto rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-inset"
            >
              {empty ?? (
                <ActivityTable
                  rows={rows}
                  selectedKey={selectedKey}
                  onSelect={setSelected}
                  onKill={setKillTarget}
                  onCast={openCast}
                  canCast={canCast}
                  sort={sort}
                  onSort={toggleSort}
                />
              )}
            </section>
          </div>
          {selectedRow ? (
            <section
              aria-label={selectedRow.kind === "played" ? "Stream detail" : "Broadcast detail"}
              className="flex min-h-40 flex-1 flex-col overflow-hidden rounded-xl border bg-card p-4"
            >
              {detail(selectedRow)}
            </section>
          ) : null}
        </div>
        <Sheet open={sheetOpen && sheetRow !== null} onOpenChange={setSheetOpen}>
          <SheetContent
            side="bottom"
            className="max-h-[88dvh] gap-0 overflow-hidden rounded-t-2xl px-4 pt-5 pb-[calc(1rem+env(safe-area-inset-bottom))] xl:hidden"
          >
            <SheetTitle className="sr-only">
              {sheetRow?.kind === "broadcast" ? "Broadcast detail" : "Stream detail"}
            </SheetTitle>
            <SheetDescription className="sr-only">
              {sheetRow?.kind === "broadcast"
                ? "Ingest, producer, catalog and served peers for the selected broadcast."
                : "Status, viewers and actions for the selected stream."}
            </SheetDescription>
            {sheetRow ? (
              // One scroller: the header and tabs stay put, only the tab's content scrolls.
              <div className="flex min-h-0 flex-auto flex-col pr-6">{detail(sheetRow)}</div>
            ) : null}
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <StreamHistoryContext.Provider value={streamHistory}>
      {chipSlot && activity.length > 0
        ? createPortal(<KindChips value={kind} counts={counts} onChange={setKind} />, chipSlot)
        : null}
      <TotalsStrip totals={overviewKpis(totals, history)} />
      <EngineBanners engines={banners} />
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

/**
 * The Overview section: traffic KPIs, everything active on the selected engine (played streams
 * and broadcasts), and the selected row's detail.
 */
export function OverviewPage() {
  // Sparkline history per engine, kept while this page is open (bounded: one entry per engine).
  const historyStore = useRef(new Map<string, TotalsHistory>());
  const section = sectionFor("/overview");
  const engines = useEngines();
  const { engine } = useEngineScope();

  const [chipSlot, setChipSlot] = useState<HTMLElement | null>(null);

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
          description="The dashboard server did not answer. Activity appears once it is back."
        />
      </>
    );
  } else if (!engine) {
    content = (
      <>
        <TotalsStrip />
        <Notice
          title="No engines configured"
          description="Add an engine to the dashboard's config file to monitor its activity."
        />
      </>
    );
  } else {
    // Keyed by engine: switching engines starts that engine's own selection and history.
    content = (
      <Monitor key={engine.id} engine={engine} store={historyStore.current} chipSlot={chipSlot} />
    );
  }

  return (
    // On desktop the page fills the main area instead of growing it (see the split).
    <div className="flex min-w-0 flex-col gap-4 xl:min-h-0 xl:flex-1 xl:gap-3">
      <div className="flex min-w-0 shrink-0 flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-[1_1_16rem]">
          <PageHeader section={section} />
        </div>
        <div ref={setChipSlot} className="empty:hidden" />
      </div>
      {content}
    </div>
  );
}
