import { cn } from "@/lib/utils";

export interface Total {
  key: "download" | "upload" | "peers" | "sessions" | "viewers" | "memory";
  label: string;
  /** Formatted value; null renders a placeholder until data arrives. */
  value: string | null;
  /** Secondary text, such as peers served or the admission limit. */
  hint?: string;
  /** Rate tiles reserve room for a sparkline. */
  sparkline?: boolean;
  /** Shown on phones too (the phone grid is 2x2). */
  phone?: boolean;
}

/** Placeholder totals until the stream monitor (#6) supplies real numbers. */
export const placeholderTotals: Total[] = [
  { key: "download", label: "Download", value: null, sparkline: true, phone: true },
  { key: "upload", label: "Upload", value: null, sparkline: true, phone: true },
  { key: "peers", label: "Peers", value: null, phone: true },
  { key: "sessions", label: "Sessions", value: null, phone: true },
  { key: "viewers", label: "Viewers", value: null },
  { key: "memory", label: "Memory", value: null },
];

/** Engine totals: 2x2 on a phone, three across on tablets, six across on desktop. */
export function TotalsStrip({ totals = placeholderTotals }: { totals?: Total[] }) {
  return (
    <section
      aria-label="Totals"
      className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-6"
    >
      {totals.map((total) => (
        <div
          key={total.key}
          data-total={total.key}
          className={cn(
            "min-w-0 rounded-xl border bg-card px-3 py-2.5",
            !total.phone && "hidden sm:block",
          )}
        >
          <div className="truncate text-[11px] text-muted-foreground">{total.label}</div>
          <div className="mt-0.5 flex min-w-0 items-baseline gap-1.5">
            <span
              className={cn(
                "truncate text-lg font-semibold tabular-nums",
                total.value === null && "text-muted-foreground",
              )}
            >
              {total.value ?? "–"}
            </span>
            {total.hint ? (
              <span className="truncate text-[11px] text-muted-foreground">{total.hint}</span>
            ) : null}
          </div>
          {total.sparkline ? (
            <div
              aria-hidden
              className="mt-1 h-4 rounded-sm bg-gradient-to-b from-primary/15 to-transparent"
            />
          ) : null}
        </div>
      ))}
    </section>
  );
}
