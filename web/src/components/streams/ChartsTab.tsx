import { useContext, useSyncExternalStore } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";

import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { formatBitrate, formatCount, formatMs, NONE } from "@/lib/format";
import type { StreamRow } from "@/lib/monitor";
import {
  HISTORY_WINDOW_MS,
  type HistorySample,
  type HistoryView,
  type SeriesKey,
  StreamHistoryContext,
  summarize,
} from "@/lib/stream-history";

interface Panel {
  id: string;
  title: string;
  unit: string;
  config: ChartConfig;
  format: (value: number | null) => string;
  /** Shorter axis labels, where `format` is too long for the axis. */
  tick?: (value: number) => string;
}

const formatLagMs = (value: number | null) =>
  value === null ? NONE : value === 0 ? "edge" : formatMs(value);

/** One chart per measure, each with its own axis (never two scales on one chart). */
export const PANELS: Panel[] = [
  {
    id: "transfer",
    title: "Transfer",
    unit: "bits per second",
    config: {
      down: { label: "Download", color: "var(--chart-1)" },
      up: { label: "Upload", color: "var(--chart-2)" },
    },
    format: formatBitrate,
    // The panel's unit says per second; `15.0 Mb` fits the axis where `15.0 Mb/s` wraps.
    tick: (value) => formatBitrate(value).replace("/s", ""),
  },
  {
    id: "peers",
    title: "Peers",
    unit: "count",
    config: {
      peers: { label: "Connected", color: "var(--chart-1)" },
      served: { label: "Served", color: "var(--chart-2)" },
    },
    format: formatCount,
  },
  {
    id: "buffer",
    title: "Buffer",
    unit: "server-side media duration",
    config: {
      buffer: { label: "Output queue", color: "var(--chart-1)" },
      startupBuffer: { label: "Startup prebuffer", color: "var(--chart-2)" },
      hlsRetained: { label: "HLS retained", color: "var(--chart-3)" },
    },
    format: formatMs,
  },
  {
    id: "lag",
    title: "Behind live",
    unit: "estimated time behind the live edge",
    config: { lag: { label: "Behind live", color: "var(--chart-1)" } },
    format: formatLagMs,
  },
];

const clock = (value: unknown) =>
  typeof value === "number"
    ? new Date(value).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : "";

const shortClock = (value: unknown) =>
  typeof value === "number"
    ? new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "";

/** Axis times: with seconds while the history is short, else hours and minutes. */
function axisClock(samples: readonly HistorySample[]) {
  const span = (samples[samples.length - 1]?.t ?? 0) - (samples[0]?.t ?? 0);
  return span < 5 * 60_000 ? clock : shortClock;
}

/** Latest, min and max per series, as text: what the chart shows, for every reader. */
export function PanelSummary({
  panel,
  samples,
}: {
  panel: Panel;
  samples: readonly HistorySample[];
}) {
  return (
    <dl className="grid gap-1 text-xs">
      {Object.entries(panel.config).map(([key, item]) => {
        const summary = summarize(samples, key as SeriesKey);
        return (
          <div key={key} className="flex min-w-0 flex-wrap items-center gap-x-2" data-series={key}>
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <span
                aria-hidden
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{ background: item.color }}
              />
              {item.label}
            </dt>
            <dd className="font-medium tabular-nums" data-latest>
              {panel.format(summary.latest)}
            </dd>
            <dd className="text-muted-foreground tabular-nums">
              <span className="sr-only">, </span>min {panel.format(summary.min)}
              <span className="sr-only">,</span> · max {panel.format(summary.max)}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function ChartPanel({ panel, samples }: { panel: Panel; samples: readonly HistorySample[] }) {
  const keys = Object.keys(panel.config);
  return (
    <section
      aria-labelledby={`chart-${panel.id}`}
      data-chart={panel.id}
      className="flex min-w-0 flex-col gap-2 rounded-lg border p-3"
    >
      <div className="flex min-w-0 items-baseline justify-between gap-2">
        <h3 id={`chart-${panel.id}`} className="text-sm font-medium">
          {panel.title}
        </h3>
        <span className="truncate text-[11px] text-muted-foreground">{panel.unit}</span>
      </div>
      <PanelSummary panel={panel} samples={samples} />
      {/* The summary above carries the numbers; the plot is a picture of the same samples. */}
      <div aria-hidden className="h-32 min-w-0">
        <ChartContainer config={panel.config} className="h-full w-full">
          <LineChart
            // The text summary is the accessible view; the plot itself is not focusable.
            accessibilityLayer={false}
            data={samples as HistorySample[]}
            margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
          >
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={["dataMin", "dataMax"]}
              tickFormatter={axisClock(samples)}
              tickLine={false}
              axisLine={false}
              minTickGap={56}
              tickMargin={6}
            />
            <YAxis
              width={64}
              tickLine={false}
              axisLine={false}
              tickCount={3}
              allowDecimals={false}
              domain={[0, "auto"]}
              tickFormatter={(value: number) => (panel.tick ?? panel.format)(value)}
            />
            <ChartTooltip
              isAnimationActive={false}
              cursor={{ strokeWidth: 1 }}
              content={<ChartTooltipContent labelFormatter={clock} valueFormatter={panel.format} />}
            />
            {keys.map((key) => (
              <Line
                key={key}
                dataKey={key}
                type="linear"
                stroke={`var(--color-${key})`}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4 }}
                connectNulls={false}
                // Updates arrive every second: animating each one would only make the line jitter,
                // and this also honours reduced-motion preferences.
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ChartContainer>
      </div>
    </section>
  );
}

/** Where the samples come from right now. */
export function updateSource(row: Pick<StreamRow, "live" | "stale" | "status" | "statusError">) {
  if (row.live) return "live from the event feed every second";
  if (row.status === null) return "paused: the stream has ended";
  if (row.stale) return "paused while the engine does not answer (gaps show as breaks)";
  if (row.statusError) return "paused: the last status check failed (gaps show as breaks)";
  return "polled every two seconds";
}

const EMPTY_VIEW: HistoryView = { key: null, samples: [] };
const noSubscribe = () => () => {};
const emptyView = () => EMPTY_VIEW;

/**
 * The Charts tab: the selected stream's last ten minutes, sampled in this browser tab from the
 * event feed (every second) or from polling (every two seconds). The history lives in the
 * monitor, so it survives switching tabs; it starts over when another stream is selected.
 */
export function ChartsTab({ row }: { row: StreamRow }) {
  const history = useContext(StreamHistoryContext);
  const view = useSyncExternalStore(
    history?.subscribe ?? noSubscribe,
    history?.getView ?? emptyView,
    history?.getView ?? emptyView,
  );
  const samples = view.key === row.entry.key ? view.samples : [];
  const minutes = Math.round(HISTORY_WINDOW_MS / 60_000);
  return (
    <div className="flex min-w-0 flex-col gap-3" data-samples={samples.length}>
      {row.status === null ? (
        <p className="text-sm text-muted-foreground">This stream has ended.</p>
      ) : samples.length < 2 ? (
        <p role="status" className="text-sm text-muted-foreground">
          Collecting samples: the charts fill in as updates arrive.
        </p>
      ) : null}
      <div className="grid min-w-0 gap-3 lg:grid-cols-2">
        {PANELS.map((panel) => (
          <ChartPanel key={panel.id} panel={panel} samples={samples} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        The last {minutes} minutes, kept in this browser tab while the stream is selected,{" "}
        {updateSource(row)}.
      </p>
    </div>
  );
}
