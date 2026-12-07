import type { KeyboardEvent } from "react";

import {
  BufferBar,
  formatLag,
  rowBadge,
  StatePill,
  StreamActions,
} from "@/components/streams/parts";
import { formatBitrate, formatCount, formatRate, NONE } from "@/lib/format";
import type { StreamRow } from "@/lib/monitor";
import { downloadRate, type StreamStatus, shortId, streamName } from "@/lib/streams";
import { cn } from "@/lib/utils";

/** How the stream is watched (`ts, hls`), `none` when nothing is attached, null when unknown. */
export function outputsText(status: StreamStatus | null | undefined): string | null {
  if (!status?.outputs) return null;
  return status.outputs.length === 0 ? "none" : status.outputs.join(", ");
}

export function peersText(row: StreamRow): string {
  const peers = row.status?.peers ?? null;
  if (peers === null) return NONE;
  const served = row.status?.peersServed ?? null;
  return served === null ? String(peers) : `${peers} (${served})`;
}

/** Arrow keys move between rows' select buttons. */
function moveFocus(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const buttons = [
    ...(event.currentTarget
      .closest("table")
      ?.querySelectorAll<HTMLButtonElement>("button[data-row-select]") ?? []),
  ];
  const index = buttons.indexOf(event.currentTarget);
  const next = buttons[index + (event.key === "ArrowDown" ? 1 : -1)];
  if (next) {
    event.preventDefault();
    next.focus();
    next.click();
  }
}

const th = "px-2 py-2 text-left font-medium text-muted-foreground";
const td = "truncate px-2 py-2";

/**
 * Desktop stream table. Each row's name is a button stretched over the row, so the whole row
 * is clickable and every row is reachable with Tab (and Arrow keys between rows).
 */
export function StreamsTable({
  rows,
  showEngine,
  selectedKey,
  onSelect,
  onKill,
  onCast,
  canCast = () => true,
}: {
  rows: StreamRow[];
  showEngine: boolean;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onKill: (row: StreamRow) => void;
  /** Opens the cast picker; rows on engines where `canCast` is false get no Cast action. */
  onCast?: (row: StreamRow) => void;
  canCast?: (row: StreamRow) => boolean;
}) {
  return (
    // Framed and scrolled by the split's table pane (StreamsSplit). The header stays in view while
    // rows scroll: it sits above the rows' action buttons (z-10) and draws its rule as a shadow,
    // because a sticky header's own border scrolls away with border-collapse.
    <div>
      <table aria-label="Streams" className="w-full table-fixed border-collapse text-xs">
        <thead className="sticky top-0 z-20 bg-card shadow-[inset_0_-1px_0_var(--color-border)]">
          <tr>
            <th scope="col" className={th}>
              Stream
            </th>
            {showEngine ? (
              <th scope="col" className={cn(th, "w-24")}>
                Engine
              </th>
            ) : null}
            <th scope="col" className={cn(th, "w-24")}>
              State
            </th>
            <th scope="col" className={cn(th, "w-14 text-right")}>
              Viewers
            </th>
            <th scope="col" className={cn(th, "w-14 text-right")} title="Connected (served)">
              Peers
            </th>
            <th scope="col" className={cn(th, "w-[4.5rem] text-right")}>
              Down
            </th>
            <th scope="col" className={cn(th, "w-[4.5rem] text-right")}>
              Up
            </th>
            <th scope="col" className={cn(th, "w-[4.5rem] text-right")} title="Advertised bitrate">
              Bitrate
            </th>
            <th scope="col" className={cn(th, "w-[5.5rem]")}>
              Buffer
            </th>
            <th scope="col" className={cn(th, "w-14 text-right")}>
              Behind live
            </th>
            <th scope="col" className={cn(th, "w-12")}>
              Outputs
            </th>
            <th scope="col" className={cn(th, "w-[6.5rem]")}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const name = streamName(row.entry, row.status);
            const selected = row.entry.key === selectedKey;
            const status = row.status ?? null;
            const bitrate = status?.metadata?.bitrate ?? row.entry.metadata.bitrate;
            return (
              <tr
                key={row.entry.key}
                data-stream={row.entry.key}
                data-selected={selected || undefined}
                data-stale={row.stale || undefined}
                title={
                  row.stale
                    ? "Last known state: the engine did not answer the last check"
                    : undefined
                }
                className={cn(
                  "relative border-b last:border-b-0 hover:bg-accent/40",
                  selected && "bg-accent/60 hover:bg-accent/60",
                  row.stale && "opacity-50",
                )}
              >
                <td className="px-2 py-2">
                  <button
                    type="button"
                    data-row-select
                    aria-pressed={selected}
                    onClick={() => onSelect(row.entry.key)}
                    onKeyDown={moveFocus}
                    className="block w-full min-w-0 rounded-sm text-left outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset"
                  >
                    <span className="block truncate text-sm font-medium">{name}</span>
                    <span className="block truncate font-mono text-[11px] text-muted-foreground">
                      {row.entry.network} · {shortId(row.entry.id)}
                    </span>
                  </button>
                </td>
                {showEngine ? <td className={td}>{row.engine.name}</td> : null}
                <td className="px-2 py-2">
                  <StatePill badge={rowBadge(row)} />
                </td>
                <td className={cn(td, "text-right tabular-nums")}>{row.entry.clients}</td>
                <td
                  className={cn(td, "text-right tabular-nums")}
                  title={
                    status?.peers != null
                      ? `${status.peers} connected, ${formatCount(status.peersServed)} served`
                      : undefined
                  }
                >
                  {peersText(row)}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {formatRate(downloadRate(status))}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {formatRate(status?.uploadRate ?? null)}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>{formatBitrate(bitrate)}</td>
                <td className="px-2 py-2">
                  <BufferBar ms={status?.bufferMs} />
                </td>
                <td className={cn(td, "text-right tabular-nums")}>{formatLag(status?.lag)}</td>
                <td
                  className={cn(td, !status?.outputs?.length && "text-muted-foreground")}
                  title={outputsText(status) ?? "Not reported by this engine"}
                >
                  {outputsText(status) ?? NONE}
                </td>
                <td className="px-1 py-1">
                  <StreamActions
                    name={name}
                    stream={row.entry}
                    onKill={() => onKill(row)}
                    onCast={onCast && canCast(row) ? () => onCast(row) : undefined}
                    className="relative z-10"
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
