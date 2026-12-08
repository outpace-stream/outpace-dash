import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { isValidStreamKey, useEventFeed } from "@/lib/event-feed";
import {
  engineStreams,
  feedKey,
  LIVE_TIMEOUT_MS,
  parseStreamDetail,
  statusFromFeed,
} from "@/lib/live-feed";
import { fetchStatus, SELECTED_INTERVAL_MS, statusKey } from "@/lib/monitor";
import type { StreamStatus } from "@/lib/streams";

export interface WatchedStatus {
  /** Undefined while loading; null when the engine has no session for the stream. */
  status: StreamStatus | null | undefined;
  error: Error | null;
  /** The status arrives on the event feed (not polled) right now. */
  live: boolean;
}

/**
 * The full status of the stream playing in the browser, for its stats strip. It reads the merged
 * event feed's `stream` messages when the dashboard server follows the engine, and polls the
 * status route every {@link SELECTED_INTERVAL_MS} otherwise (or while the feed is silent). It
 * shares the Overview's cache entry for the stream, so both views read one source. Polling uses
 * TanStack Query's default `refetchIntervalInBackground: false`: a hidden tab sends nothing, and
 * the feed lets go of a hidden tab's connection by itself.
 */
export function useWatchedStatus(engineId: string, network: string, selector: string) {
  const client = useQueryClient();
  const key = feedKey({ engineId, network, id: selector });
  const valid = isValidStreamKey(key);
  const feed = useEventFeed({ streams: valid ? [key] : [] });
  const [liveAt, setLiveAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const queryKey = statusKey(engineId, network, selector);

  useEffect(() => {
    if (!valid) return;
    const wanted = `${network}:${selector}`;
    return feed.on("stream", (message) => {
      if (message.engine !== engineId || message.polled || message.stream !== wanted) return;
      const detail = parseStreamDetail(engineId, message.stream, message.data);
      if (!detail) return;
      const at = Date.now();
      client.setQueryData<StreamStatus | null>(
        statusKey(engineId, network, selector),
        (previous) => (detail.status === null ? null : statusFromFeed(detail.status, at, previous)),
      );
      setLiveAt(at);
    });
  }, [feed, client, engineId, network, selector, valid]);

  // Silence ends liveness even without a message saying so: re-check once a second while the
  // engine is followed through the feed.
  const linked = valid && engineStreams(feed.connection, feed.engines[engineId]);
  useEffect(() => {
    if (!linked) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [linked]);
  const live = linked && liveAt !== null && now - liveAt < LIVE_TIMEOUT_MS;

  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchStatus(client, { engineId, network, id: selector }, signal),
    enabled: !live,
    refetchInterval: SELECTED_INTERVAL_MS,
    retry: false,
  });

  return {
    status: query.data,
    error: live ? null : (query.error ?? null),
    live,
  } satisfies WatchedStatus;
}
