/**
 * Recent totals for the sparklines: a small client-side ring of per-poll samples, kept per
 * engine scope while the Streams page is open. Bounded at HISTORY_SAMPLES per scope.
 */

import type { MonitorTotals } from "@/lib/streams";

/** About three minutes at the 3 s list poll. */
export const HISTORY_SAMPLES = 60;
/**
 * Status answers arrive one stream at a time; samples closer together than this belong to the
 * same poll and are skipped, so one sample stands for one poll.
 */
export const SAMPLE_MIN_GAP_MS = 2_500;

export interface TotalsHistory {
  download: (number | null)[];
  upload: (number | null)[];
  /** Client time of the last sample; 0 before the first. */
  at: number;
}

export const emptyHistory = (): TotalsHistory => ({ download: [], upload: [], at: 0 });

function append(values: (number | null)[], value: number | null) {
  const next = values.length >= HISTORY_SAMPLES ? values.slice(1) : values.slice();
  next.push(value);
  return next;
}

/** Adds one sample, or returns `history` unchanged when the last one is too recent. */
export function pushSample(
  history: TotalsHistory,
  totals: Pick<MonitorTotals, "download" | "upload">,
  now: number,
): TotalsHistory {
  if (history.at !== 0 && now - history.at < SAMPLE_MIN_GAP_MS) return history;
  return {
    download: append(history.download, totals.download),
    upload: append(history.upload, totals.upload),
    at: now,
  };
}
