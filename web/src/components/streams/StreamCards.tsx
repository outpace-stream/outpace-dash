import { ChevronRight } from "lucide-react";

import { formatLag, rowBadge, StatePill } from "@/components/streams/parts";
import { peersText } from "@/components/streams/StreamsTable";
import { formatMs, formatRate } from "@/lib/format";
import type { StreamRow } from "@/lib/monitor";
import { downloadRate, shortId, streamName } from "@/lib/streams";

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <span className="min-w-0 truncate">
      <span className="font-semibold text-foreground tabular-nums">{value}</span> {label}
    </span>
  );
}

/** Phone and tablet stream list: one card per stream; tapping opens its detail sheet. */
export function StreamCards({
  rows,
  showEngine,
  onOpen,
}: {
  rows: StreamRow[];
  showEngine: boolean;
  onOpen: (key: string) => void;
}) {
  return (
    <ul aria-label="Streams" className="flex flex-col gap-2">
      {rows.map((row) => {
        const name = streamName(row.entry, row.status);
        const status = row.status ?? null;
        return (
          <li
            key={row.entry.key}
            data-stream={row.entry.key}
            data-stale={row.stale || undefined}
            title={
              row.stale ? "Last known state: the engine did not answer the last check" : undefined
            }
            className={row.stale ? "opacity-50" : undefined}
          >
            <button
              type="button"
              onClick={() => onOpen(row.entry.key)}
              className="flex w-full min-w-0 items-center gap-2 rounded-xl border bg-card px-3 py-2.5 text-left outline-none hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{name}</span>
                  <StatePill badge={rowBadge(row)} className="shrink-0" />
                </span>
                <span className="truncate font-mono text-[11px] text-muted-foreground">
                  {showEngine ? `${row.engine.name} · ` : ""}
                  {row.entry.network} · {shortId(row.entry.id)}
                </span>
                <span className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-4">
                  <Metric label="peers" value={peersText(row)} />
                  <Metric
                    label={row.entry.clients === 1 ? "viewer" : "viewers"}
                    value={String(row.entry.clients)}
                  />
                  <Metric label="down" value={formatRate(downloadRate(status))} />
                  <Metric label="up" value={formatRate(status?.uploadRate ?? null)} />
                  <Metric label="buffer" value={formatMs(status?.bufferMs ?? null)} />
                  <Metric label="behind" value={formatLag(status?.lag)} />
                </span>
              </span>
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
