import { panelClass } from "@/components/layout/Page";
import { cn } from "@/lib/utils";

export interface Total {
  key: "download" | "upload" | "peers" | "sessions" | "viewers" | "memory";
  label: string;
  /** Formatted value; null renders a placeholder until data arrives. */
  value: string | null;
  /** Secondary text, such as peers served or the admission limit. */
  hint?: string;
  /** Parts under the value, such as a rate's split by kind; they wrap, never truncate. */
  detail?: string[];
  /** A wide tile (two columns on desktop), for values with a detail split. */
  wide?: boolean;
  /** Tooltip for the whole tile, such as where its value comes from. */
  title?: string;
  /** Rate tiles reserve room for a sparkline. */
  sparkline?: boolean;
  /** Recent samples for the sparkline, oldest first; null is a gap. */
  history?: (number | null)[];
  /** Shown on phones too (the phone grid is 2x2). */
  phone?: boolean;
}

/** Totals with no data yet (loading, or no engine in scope). */
export const placeholderTotals: Total[] = [
  {
    key: "download",
    label: "Download",
    value: null,
    detail: [],
    wide: true,
    sparkline: true,
    phone: true,
  },
  {
    key: "upload",
    label: "Upload",
    value: null,
    detail: [],
    wide: true,
    sparkline: true,
    phone: true,
  },
  { key: "peers", label: "Peers", value: null, phone: true },
  { key: "sessions", label: "Sessions", value: null, phone: true },
  { key: "viewers", label: "Viewers", value: null },
  { key: "memory", label: "Memory", value: null },
];

/**
 * A small area chart of recent samples, scaled to its own peak. Until two samples exist it is
 * an empty band of the same height, so tiles do not jump.
 */
export function Sparkline({ values: samples }: { values: (number | null)[] }) {
  // Samples taken before any rate was known would only push the line to the right.
  const start = samples.findIndex((v) => v !== null);
  const values = start < 0 ? [] : samples.slice(start);
  const known = values.filter((v): v is number => v !== null);
  if (known.length < 2) {
    return (
      <div
        aria-hidden
        className="mt-1 h-4 rounded-sm bg-gradient-to-b from-primary/15 to-transparent"
      />
    );
  }
  const peak = Math.max(...known, 1);
  const step = 100 / Math.max(values.length - 1, 1);
  // Gaps (null) split the line into runs; each run is drawn as its own area.
  const runs: [number, number][][] = [];
  let run: [number, number][] = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (run.length) runs.push(run);
      run = [];
      return;
    }
    run.push([index * step, 15 - (value / peak) * 14]);
  });
  if (run.length) runs.push(run);
  return (
    <svg
      aria-hidden
      data-sparkline={known.length}
      viewBox="0 0 100 16"
      preserveAspectRatio="none"
      className="mt-1 block h-4 w-full overflow-visible text-primary"
    >
      {runs.map((points) => {
        const line = points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
        const first = points[0]?.[0] ?? 0;
        const last = points[points.length - 1]?.[0] ?? 0;
        return (
          <g key={first}>
            <polygon
              points={`${first.toFixed(2)},16 ${line} ${last.toFixed(2)},16`}
              className="fill-current opacity-15"
            />
            <polyline
              points={line}
              fill="none"
              className="stroke-current"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          </g>
        );
      })}
    </svg>
  );
}

/**
 * Engine totals in one panel, split by vertical hairlines (the first of each line is clipped away):
 * 2x2 on a phone, three across on tablets, one row on desktop (wide ones take two of its eight
 * columns). Where the page
 * scrolls in the main area (tablets) the strip sticks to its top; on desktop it sits above the
 * split, which scrolls instead.
 */
export function TotalsStrip({ totals = placeholderTotals }: { totals?: Total[] }) {
  return (
    <section
      aria-label="Totals"
      data-panel
      className={cn(
        panelClass,
        "shrink-0 py-3 md:max-xl:sticky md:max-xl:top-0 md:max-xl:z-20 xl:py-2",
      )}
    >
      <div className="overflow-hidden">
        <div className="-ml-[17px] grid min-w-0 grid-cols-2 gap-y-3 sm:grid-cols-3 xl:grid-cols-8">
          {totals.map((total) => (
            <div
              key={total.key}
              data-total={total.key}
              title={total.title}
              className={cn(
                "min-w-0 border-l pr-3 pl-4",
                !total.phone && "hidden sm:block",
                total.wide && "xl:col-span-2",
              )}
            >
              <div className="truncate text-[11px] text-muted-foreground">{total.label}</div>
              <div className="mt-0.5 flex min-w-0 items-baseline gap-1.5">
                <span
                  className={cn(
                    "truncate text-lg font-semibold tabular-nums xl:text-base",
                    total.value === null && "text-muted-foreground",
                  )}
                >
                  {total.value ?? "–"}
                </span>
                {total.hint ? (
                  <span className="truncate text-[11px] text-muted-foreground">{total.hint}</span>
                ) : null}
              </div>
              {total.detail !== undefined ? (
                <div
                  data-total-detail
                  className="flex min-h-[1lh] min-w-0 flex-wrap gap-x-2 text-[11px] text-muted-foreground tabular-nums"
                >
                  {total.detail.map((part) => (
                    <span key={part} className="whitespace-nowrap">
                      {part}
                    </span>
                  ))}
                </div>
              ) : null}
              {total.sparkline ? <Sparkline values={total.history ?? []} /> : null}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
