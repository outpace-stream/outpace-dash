/**
 * The selected stream's recent history for the Charts tab: about ten minutes of samples kept in
 * the browser (nothing is stored on the server or the engine). One sample per status update, at
 * most one per second: the event feed's `stream` messages arrive every second, a polled status
 * every two. Bounded at {@link HISTORY_CAPACITY} samples and {@link HISTORY_WINDOW_MS} of time.
 */

import { createContext } from "react";

import { Ring } from "@/lib/ring";
import type { StreamStatus } from "@/lib/streams";

export const HISTORY_WINDOW_MS = 10 * 60_000;
/** One sample per second over the window. */
export const HISTORY_CAPACITY = 600;
/** Updates closer together than this replace the last sample instead of adding one. */
export const HISTORY_MIN_GAP_MS = 900;
/**
 * A pause longer than this between updates (the feed and polling both stalled, the browser tab
 * was hidden) is drawn as a break: an empty sample goes in between, so lines do not bridge it.
 */
export const HISTORY_BREAK_MS = 5_000;

export interface HistorySample {
  /** Client time, milliseconds. */
  t: number;
  /** Download, bits per second. */
  down: number | null;
  /** Upload, bits per second. */
  up: number | null;
  peers: number | null;
  served: number | null;
  /** Server-side buffer, milliseconds. */
  buffer: number | null;
  startupBuffer?: number | null;
  hlsRetained?: number | null;
  /** Estimated time behind the live edge, milliseconds. */
  lag: number | null;
  /** The cumulative upload counter, to notice a session restarted under the same id. */
  uploaded: number | null;
}

export function sampleFromStatus(status: StreamStatus): HistorySample {
  return {
    t: status.fetchedAt,
    down: status.bitrate,
    up: status.uploadRate === null ? null : status.uploadRate * 8,
    peers: status.peers,
    served: status.peersServed,
    buffer: status.cushion ? status.cushion.queuedMs : status.bufferMs,
    startupBuffer: status.cushion?.startup?.reservoirMs,
    hlsRetained: status.cushion?.hlsRetainedMs,
    lag: status.lag?.headPieces === 0 ? 0 : (status.lag?.headMs ?? null),
    uploaded: status.uploaded,
  };
}

export interface HistoryView {
  /** The stream the samples belong to (`{engine}/{network}/{id}`), or null. */
  key: string | null;
  samples: readonly HistorySample[];
}

const EMPTY: HistoryView = { key: null, samples: [] };

/**
 * History of one stream at a time. Switching to another stream (or {@link reset}) starts over,
 * so the chart never mixes two streams or two sessions. Subscribable for `useSyncExternalStore`.
 */
export class StreamHistory {
  private readonly ring = new Ring<HistorySample>(HISTORY_CAPACITY);
  private key: string | null = null;
  private view: HistoryView = EMPTY;
  private readonly listeners = new Set<() => void>();

  get current(): string | null {
    return this.key;
  }

  getView = (): HistoryView => this.view;

  subscribe = (onChange: () => void): (() => void) => {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  };

  /** Forgets the samples and follows `key` (null: none). */
  reset(key: string | null) {
    if (key === this.key && this.ring.size === 0) return;
    this.key = key;
    this.ring.clear();
    this.publish();
  }

  /** Adds one sample for `key`, starting over when the key changed or the session restarted. */
  push(key: string, sample: HistorySample) {
    if (key !== this.key) this.reset(key);
    const last = this.ring.last();
    if (last) {
      // A counter that went down (or time that went backwards) is a different session.
      const restarted =
        (last.uploaded !== null && sample.uploaded !== null && sample.uploaded < last.uploaded) ||
        sample.t < last.t;
      if (restarted) this.ring.clear();
      else if (sample.t === last.t) return;
    }
    const previous = this.ring.last();
    if (previous && sample.t - previous.t > HISTORY_BREAK_MS) {
      this.ring.push({
        t: previous.t + HISTORY_MIN_GAP_MS,
        down: null,
        up: null,
        peers: null,
        served: null,
        buffer: null,
        lag: null,
        uploaded: previous.uploaded,
      });
      this.ring.push(sample);
    } else if (previous && sample.t - previous.t < HISTORY_MIN_GAP_MS) {
      this.ring.replaceLast(sample);
    } else {
      this.ring.push(sample);
    }
    this.ring.dropWhile((item) => item.t < sample.t - HISTORY_WINDOW_MS);
    this.publish();
  }

  private publish() {
    this.view = { key: this.key, samples: this.ring.toArray() };
    for (const listener of this.listeners) listener();
  }
}

export type SeriesKey = Exclude<keyof HistorySample, "t" | "uploaded">;

export interface SeriesSummary {
  latest: number | null;
  min: number | null;
  max: number | null;
}

/** Latest, min and max of one series; unknown samples are skipped. */
export function summarize(samples: readonly HistorySample[], key: SeriesKey): SeriesSummary {
  let min: number | null = null;
  let max: number | null = null;
  for (const sample of samples) {
    const value = sample[key];
    if (value == null) continue;
    min = min === null ? value : Math.min(min, value);
    max = max === null ? value : Math.max(max, value);
  }
  const latest = samples.length === 0 ? null : (samples[samples.length - 1]?.[key] ?? null);
  return { latest, min, max };
}

/** The Overview's stream history, for the Charts tab (null outside the monitor). */
export const StreamHistoryContext = createContext<StreamHistory | null>(null);
