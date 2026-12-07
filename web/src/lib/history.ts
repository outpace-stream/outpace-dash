/**
 * Recent totals for the sparklines: a small client-side ring of samples taken on a fixed clock,
 * kept per engine scope while the Overview is open. Bounded at HISTORY_SAMPLES per scope.
 */

import type { MonitorTotals } from "@/lib/streams";

/** One sample every 3 seconds, whatever answered in between, so the spacing is even. */
export const SAMPLE_INTERVAL_MS = 3_000;
/** Three minutes at SAMPLE_INTERVAL_MS. */
export const HISTORY_SAMPLES = 60;

export interface TotalsHistory {
  download: (number | null)[];
  upload: (number | null)[];
}

export const emptyHistory = (): TotalsHistory => ({ download: [], upload: [] });

function append(values: (number | null)[], value: number | null) {
  const next = values.length >= HISTORY_SAMPLES ? values.slice(1) : values.slice();
  next.push(value);
  return next;
}

/** Adds one sample, dropping the oldest once HISTORY_SAMPLES are kept. */
export function pushSample(
  history: TotalsHistory,
  totals: Pick<MonitorTotals, "download" | "upload">,
): TotalsHistory {
  return {
    download: append(history.download, totals.download),
    upload: append(history.upload, totals.upload),
  };
}
