/**
 * Chart primitives in the shape of shadcn/ui's `chart` component, on Recharts. Differences: the
 * series colors are set as inline CSS variables on the container (no injected `<style>` element,
 * so a strict Content-Security-Policy keeps working), and the tooltip formats values with a
 * function the caller passes. Import it only from lazily loaded code: it pulls in Recharts.
 */

import {
  type ComponentProps,
  type CSSProperties,
  createContext,
  type ReactNode,
  useContext,
} from "react";
import * as Recharts from "recharts";

import { cn } from "@/lib/utils";

export type ChartConfig = Record<string, { label: string; color: string }>;

const ChartContext = createContext<ChartConfig | null>(null);

function useChart(): ChartConfig {
  const config = useContext(ChartContext);
  if (!config) throw new Error("useChart must be used within a <ChartContainer />");
  return config;
}

/** Sizes the chart to its box and exposes each series color as `--color-<key>`. */
export function ChartContainer({
  config,
  className,
  children,
  ...props
}: ComponentProps<"div"> & {
  config: ChartConfig;
  children: ComponentProps<typeof Recharts.ResponsiveContainer>["children"];
}) {
  const style = Object.fromEntries(
    Object.entries(config).map(([key, item]) => [`--color-${key}`, item.color]),
  ) as CSSProperties;
  return (
    <ChartContext.Provider value={config}>
      <div
        data-slot="chart"
        style={style}
        className={cn(
          "flex aspect-auto justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line]:stroke-border/60 [&_.recharts-curve.recharts-tooltip-cursor]:stroke-border [&_.recharts-surface]:outline-hidden",
          className,
        )}
        {...props}
      >
        <Recharts.ResponsiveContainer minWidth={0} initialDimension={{ width: 320, height: 128 }}>
          {children}
        </Recharts.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

export const ChartTooltip = Recharts.Tooltip;

interface TooltipEntry {
  dataKey?: string | number | ((obj: unknown) => unknown);
  value?: unknown;
}

/** The tooltip body: the time, then one line per series (swatch, label, value). */
export function ChartTooltipContent({
  active,
  payload,
  label,
  labelFormatter,
  valueFormatter,
}: {
  active?: boolean;
  payload?: readonly TooltipEntry[];
  label?: unknown;
  labelFormatter: (label: unknown) => ReactNode;
  valueFormatter: (value: number | null) => string;
}) {
  const config = useChart();
  if (!active || !payload?.length) return null;
  return (
    <div className="grid min-w-32 gap-1 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-lg">
      <div className="font-medium">{labelFormatter(label)}</div>
      {payload.map((entry) => {
        const key = String(entry.dataKey);
        const item = config[key];
        if (!item) return null;
        const value = typeof entry.value === "number" ? entry.value : null;
        return (
          <div key={key} className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-[2px]"
              style={{ background: `var(--color-${key})` }}
            />
            <span className="text-muted-foreground">{item.label}</span>
            <span className="ml-auto font-mono tabular-nums">{valueFormatter(value)}</span>
          </div>
        );
      })}
    </div>
  );
}
