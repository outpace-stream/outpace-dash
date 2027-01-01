import type { ReactNode } from "react";

import type { Tone } from "@/features/ops/components";
import { cn } from "@/lib/utils";

import { panelClass } from "./Page";
import { TONE_DOT } from "./Status";

/** One headline number: label, value and an optional short hint. */
export interface Stat {
  key: string;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  /** Puts a dot before the value; for values that can be right or wrong. */
  tone?: Tone;
  title?: string;
}

/**
 * A page's headline numbers, split by vertical hairlines: two across on a phone, three on a
 * tablet, all in one line on a desktop. The first hairline of each line is clipped away, so the
 * numbers line up with the panels' content.
 */
export function StatStrip({ stats, label }: { stats: Stat[]; label: string }) {
  return (
    <section data-panel aria-label={label} className={cn(panelClass, "py-3")}>
      <div className="overflow-hidden">
        <div className="-ml-[17px] grid min-w-0 grid-cols-2 gap-y-4 sm:grid-cols-3 xl:grid-cols-6">
          {stats.map((stat) => (
            <div
              key={stat.key}
              data-stat={stat.key}
              title={stat.title}
              className="flex min-w-0 flex-col gap-0.5 border-l pr-2 pl-4"
            >
              <div className="truncate text-xs text-muted-foreground">{stat.label}</div>
              <div className="flex min-w-0 items-baseline gap-1.5">
                {stat.tone && stat.tone !== "neutral" ? (
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 shrink-0 self-center rounded-full",
                      TONE_DOT[stat.tone],
                    )}
                  />
                ) : null}
                <span className="truncate text-lg font-semibold leading-tight tabular-nums">
                  {stat.value}
                </span>
                {stat.hint ? (
                  <span className="truncate text-xs text-muted-foreground">{stat.hint}</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
