import { ChevronRight } from "lucide-react";
import { panelClass } from "@/components/layout/Page";
import { activitySubtitle, KindPill, peersText } from "@/components/overview/ActivityTable";
import { formatLag, StatePill, StreamBuffer } from "@/components/streams/parts";
import { formatMs, formatRate } from "@/lib/format";
import {
  type ActivityRow,
  activityBadge,
  activityIn,
  activityName,
  activityOut,
  activityStale,
} from "@/lib/overview";
import { cn } from "@/lib/utils";

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <span className="min-w-0 truncate">
      <span className="font-semibold text-foreground tabular-nums">{value}</span> {label}
    </span>
  );
}

/**
 * Phone and tablet activity list, one panel: a row per played stream or broadcast, with only the
 * metrics that apply to its kind; tapping opens its detail sheet.
 */
export function ActivityCards({
  rows,
  onOpen,
}: {
  rows: ActivityRow[];
  onOpen: (key: string) => void;
}) {
  return (
    <ul aria-label="Activity" data-panel className={cn(panelClass, "flex flex-col divide-y py-1")}>
      {rows.map((item) => {
        const name = activityName(item);
        const stale = activityStale(item);
        return (
          <li
            key={item.key}
            data-row={item.key}
            data-kind={item.kind}
            data-stream={item.kind === "played" ? item.key : undefined}
            data-stale={stale || undefined}
            title={stale ? "Last known state: the engine did not answer the last check" : undefined}
            className={stale ? "opacity-50" : undefined}
          >
            <button
              type="button"
              onClick={() => onOpen(item.key)}
              className="relative isolate flex w-full min-w-0 before:absolute before:-inset-x-2 before:inset-y-0 before:-z-10 before:rounded-sm hover:before:bg-muted/50 items-center gap-2 rounded-md py-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{name}</span>
                  <StatePill badge={activityBadge(item)} className="shrink-0" />
                </span>
                <span className="flex min-w-0 items-center gap-2">
                  <KindPill kind={item.kind} />
                  <span
                    className={cn(
                      "truncate text-[11px] text-muted-foreground",
                      item.kind === "played" && "font-mono",
                    )}
                  >
                    {activitySubtitle(item)}
                  </span>
                </span>
                <span className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-4">
                  <Metric label="in" value={formatRate(activityIn(item))} />
                  <Metric label="out" value={formatRate(activityOut(item))} />
                  <Metric label="peers" value={peersText(item)} />
                  {item.kind === "played" ? (
                    <>
                      <Metric
                        label={item.row.entry.clients === 1 ? "viewer" : "viewers"}
                        value={String(item.row.entry.clients)}
                      />
                      <div>
                        <span className="text-muted-foreground">Buffer</span>
                        <StreamBuffer status={item.row.status} />
                      </div>
                      <Metric label="behind" value={formatLag(item.row.status?.lag)} />
                    </>
                  ) : (
                    <Metric label="up" value={formatMs(item.broadcast.ingestingMs)} />
                  )}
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
