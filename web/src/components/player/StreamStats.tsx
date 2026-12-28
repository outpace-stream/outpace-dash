import type { ReactNode } from "react";

import { formatLag, StatePill, StreamBuffer } from "@/components/streams/parts";
import { formatCount, formatRate, NONE } from "@/lib/format";
import { downloadRate, type StreamStatus, stateBadge } from "@/lib/streams";
import { cn } from "@/lib/utils";
import { useWatchedStatus } from "@/lib/watch-stats";

interface Stat {
  label: string;
  value: ReactNode;
  /** A longer explanation, shown as the stat's tooltip. */
  hint?: string;
  tone?: "warn";
}

/** The live position as `cursor / head` piece indexes, or null when the engine has none. */
function position(status: StreamStatus): string | null {
  const pos = status.livepos?.pos ?? status.lag?.cursor ?? null;
  const head = status.livepos?.head ?? status.lag?.head ?? null;
  return pos === null || head === null ? null : `${pos} / ${head}`;
}

function stats(status: StreamStatus): Stat[] {
  const reconnects = status.recovery?.upstreamReconnects ?? null;
  return [
    { label: "State", value: <StatePill badge={stateBadge(status)} /> },
    { label: "Peers", value: formatCount(status.peers), hint: "Peers connected for this stream" },
    { label: "Down", value: formatRate(downloadRate(status)), hint: "Measured download rate" },
    { label: "Up", value: formatRate(status.uploadRate), hint: "Upload rate to other peers" },
    {
      label: "Behind live",
      value: formatLag(status.lag),
      hint: "How far the engine's output trails the live edge",
    },
    {
      label: "Piece / head",
      value: position(status) ?? NONE,
      hint: "The next piece taken for output, and the live head",
    },
    {
      label: "Buffer",
      value: <StreamBuffer status={status} />,
      hint: "Server-side startup prebuffer, output queue and HLS retention",
    },
    {
      label: "Reconnects",
      value: formatCount(reconnects),
      hint: "Times the engine reconnected to its upstream peers",
      tone: reconnects ? "warn" : undefined,
    },
    {
      label: "Viewers",
      value: formatCount(status.clients),
      hint: "Viewers attached to this stream on the engine, this one included",
    },
  ];
}

/**
 * A compact strip of live stats for the stream playing in the browser: state, peers, rates,
 * distance from the live edge, buffer, reconnects and viewers. Shown under the docked player.
 */
export function StreamStats({
  engineId,
  network,
  selector,
}: {
  engineId: string;
  network: string;
  selector: string;
}) {
  const { status, error } = useWatchedStatus(engineId, network, selector);
  const message =
    status === null
      ? "The engine has no session for this stream."
      : status === undefined
        ? error
          ? `Stats unavailable: ${error.message}`
          : "Loading stats…"
        : null;
  return (
    <section
      aria-label="Stream stats"
      data-testid="stream-stats"
      className="shrink-0 px-3 py-2 sm:px-0"
    >
      {message || !status ? (
        <p className="text-xs text-muted-foreground">{message}</p>
      ) : (
        <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-1.5">
          {stats(status).map((stat) => (
            <div key={stat.label} className="flex min-w-0 flex-col" title={stat.hint}>
              <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                {stat.label}
              </dt>
              <dd
                className={cn(
                  "min-h-5 text-sm whitespace-nowrap tabular-nums",
                  stat.tone === "warn" && "text-warning",
                )}
              >
                {stat.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
