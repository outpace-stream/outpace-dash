import { TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";

import { KillDialog } from "@/components/streams/KillDialog";
import { StreamCards } from "@/components/streams/StreamCards";
import { StreamDetail } from "@/components/streams/StreamDetail";
import { StreamsTable } from "@/components/streams/StreamsTable";
import { type Total, TotalsStrip } from "@/components/TotalsStrip";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { type Engine, useEngines } from "@/lib/engines";
import { formatBytes, formatCount, formatRate } from "@/lib/format";
import { type EngineState, type StreamRow, useMonitor } from "@/lib/monitor";
import { useEngineScope } from "@/lib/scope";
import type { MonitorTotals } from "@/lib/streams";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

export function monitorTotals(totals: MonitorTotals): Total[] {
  return [
    {
      key: "download",
      label: "Download",
      value: totals.download === null ? null : formatRate(totals.download),
      sparkline: true,
      phone: true,
    },
    {
      key: "upload",
      label: "Upload",
      value: totals.upload === null ? null : formatRate(totals.upload),
      sparkline: true,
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
    <div className="flex flex-col gap-2">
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
              {state.error?.message}. Its streams are missing from this view; other engines keep
              updating.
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

function Monitor({ engines, showEngine }: { engines: Engine[]; showEngine: boolean }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [killTarget, setKillTarget] = useState<StreamRow | null>(null);
  const monitor = useMonitor(engines, selected);

  // Desktop keeps a stream selected: the chosen one while it runs, else the first.
  const selectedRow =
    monitor.rows.find((row) => row.entry.key === selected) ?? monitor.rows[0] ?? null;
  const selectedKey = selectedRow?.entry.key ?? null;
  // The phone sheet shows only the stream that was tapped, never a fallback: once that stream
  // is gone the sheet closes instead of showing another stream's Kill button.
  const sheetRow = monitor.rows.find((row) => row.entry.key === selected) ?? null;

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
            rows={monitor.rows}
            showEngine={showEngine}
            onOpen={(key) => {
              setSelected(key);
              setSheetOpen(true);
            }}
          />
        </div>
        <div className="hidden flex-col gap-4 xl:flex">
          <StreamsTable
            rows={monitor.rows}
            showEngine={showEngine}
            selectedKey={selectedKey}
            onSelect={setSelected}
            onKill={setKillTarget}
          />
          {selectedRow ? (
            <section aria-label="Stream detail" className="rounded-xl border bg-card p-4">
              <StreamDetail
                row={selectedRow}
                showEngine={showEngine}
                onKill={() => setKillTarget(selectedRow)}
              />
            </section>
          ) : null}
        </div>
        <Sheet open={sheetOpen && sheetRow !== null} onOpenChange={setSheetOpen}>
          <SheetContent
            side="bottom"
            className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-2xl px-4 pt-5 pb-[calc(1rem+env(safe-area-inset-bottom))] xl:hidden"
          >
            <SheetTitle className="sr-only">Stream detail</SheetTitle>
            <SheetDescription className="sr-only">
              Status, viewers and actions for the selected stream.
            </SheetDescription>
            {sheetRow ? (
              <div className="pr-6">
                <StreamDetail
                  row={sheetRow}
                  showEngine={showEngine}
                  onKill={() => setKillTarget(sheetRow)}
                />
              </div>
            ) : null}
          </SheetContent>
        </Sheet>
      </>
    );
  }

  return (
    <>
      <TotalsStrip totals={monitorTotals(monitor.totals)} />
      <EngineBanners engines={monitor.engines} />
      {body}
      <KillDialog
        target={killTarget}
        onClose={() => setKillTarget(null)}
        onKilled={(row) => {
          if (row.entry.key === selected) setSheetOpen(false);
        }}
      />
    </>
  );
}

/** The Streams section: totals, every stream in scope, and the selected stream's detail. */
export function StreamsPage() {
  const section = sectionFor("/streams");
  const engines = useEngines();
  const { engineId } = useEngineScope();
  const all = engines.data?.engines ?? [];
  const inScope = engineId === null ? all : all.filter((engine) => engine.id === engineId);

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
  } else if (inScope.length === 0) {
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
    content = <Monitor engines={inScope} showEngine={engineId === null} />;
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader section={section} />
      {content}
    </div>
  );
}
