import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, ChevronsUpDown, Settings2 } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";

import { BufferBar, formatLag, StatePill, StreamActions } from "@/components/streams/parts";
import { Button } from "@/components/ui/button";
import { ingestLabel } from "@/lib/broadcasts";
import { formatBitrate, formatCount, formatRate, NONE } from "@/lib/format";
import type { StreamRow } from "@/lib/monitor";
import {
  type ActivityRow,
  activityBadge,
  activityIn,
  activityName,
  activityOut,
  activityServed,
  activityUpstream,
  KIND_LABEL,
} from "@/lib/overview";
import type { SortColumn, StreamSort } from "@/lib/stream-sort";
import { type StreamStatus, shortId } from "@/lib/streams";
import { cn } from "@/lib/utils";

/** How the stream is watched (`ts, hls`), `none` when nothing is attached, null when unknown. */
export function outputsText(status: StreamStatus | null | undefined): string | null {
  if (!status?.outputs) return null;
  return status.outputs.length === 0 ? "none" : status.outputs.join(", ");
}

/** `upstream (served)`; a broadcast has no upstream peers, so it shows `– (served)`. */
export function peersText(row: ActivityRow): string {
  const upstream = activityUpstream(row);
  const served = activityServed(row);
  if (row.kind === "broadcast") return served === null ? NONE : `${NONE} (${served})`;
  if (upstream === null) return NONE;
  return served === null ? String(upstream) : `${upstream} (${served})`;
}

export function peersTitle(row: ActivityRow): string | undefined {
  const upstream = activityUpstream(row);
  const served = activityServed(row);
  if (row.kind === "broadcast") {
    return served === null ? "This engine doesn't report served peers" : `${served} served`;
  }
  return upstream === null ? undefined : `${upstream} connected, ${formatCount(served)} served`;
}

/** The second line under a row's name: network and id, or the broadcast's ingest. */
export function activitySubtitle(row: ActivityRow): string {
  if (row.kind === "played") return `${row.row.entry.network} · ${shortId(row.row.entry.id)}`;
  return row.broadcast.ingest ? `${ingestLabel(row.broadcast.ingest)} ingest` : "no producer";
}

export function KindPill({ kind }: { kind: ActivityRow["kind"] }) {
  return (
    <span
      data-kind={kind}
      className={cn(
        "inline-flex items-center rounded-full border px-1.5 py-0.5 text-[11px] font-medium",
        kind === "broadcast" ? "border-primary/30 text-primary" : "text-muted-foreground",
      )}
    >
      {KIND_LABEL[kind]}
    </span>
  );
}

/** A broadcast row's action: managing it happens on the Broadcasts page. */
export function ManageBroadcastLink({ name, labels = false }: { name: string; labels?: boolean }) {
  return (
    <Button
      asChild
      variant="ghost"
      size={labels ? "sm" : "icon"}
      className={labels ? undefined : "size-7"}
    >
      <Link
        to="/broadcasts"
        aria-label={labels ? undefined : `Manage ${name} in Broadcasts`}
        title="Manage in Broadcasts"
      >
        <Settings2 />
        {labels ? "Manage in Broadcasts" : null}
      </Link>
    </Button>
  );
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
const thSortable = "p-0 text-left font-medium text-muted-foreground";

/** A column header that sorts the table: the whole cell is the button, with the order's arrow. */
function SortHeader({
  column,
  sort,
  onSort,
  align = "left",
  className,
  title,
  children,
}: {
  column: SortColumn;
  sort: StreamSort | null;
  onSort: (column: SortColumn) => void;
  align?: "left" | "right";
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const active = sort?.column === column;
  const Icon = !active ? ChevronsUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
      className={cn(thSortable, className)}
      title={title}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          "group flex w-full min-w-0 items-center gap-1 px-2 py-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          align === "right" && "flex-row-reverse text-right",
          active && "text-foreground",
        )}
      >
        <span className="min-w-0 leading-tight">{children}</span>
        <Icon
          aria-hidden
          className={cn(
            "size-3 shrink-0",
            !active && "opacity-0 group-hover:opacity-60 group-focus-visible:opacity-60",
          )}
        />
      </button>
    </th>
  );
}
const td = "truncate px-2 py-2";
/** Columns shown only on wide screens, so the name keeps room next to the Kind column. */
const WIDE = "hidden 2xl:table-cell";

/**
 * Desktop activity table: played streams and broadcasts with shared columns, blank where a
 * column does not apply. Each row's name is a button stretched over the row, so the whole row
 * is clickable and every row is reachable with Tab (and Arrow keys between rows).
 */
export function ActivityTable({
  rows,
  selectedKey,
  onSelect,
  onKill,
  onCast,
  canCast = () => true,
  sort = null,
  onSort,
}: {
  rows: ActivityRow[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onKill: (row: StreamRow) => void;
  /** Opens the cast picker; rows on engines where `canCast` is false get no Cast action. */
  onCast?: (row: StreamRow) => void;
  canCast?: (row: StreamRow) => boolean;
  /** The current order; rows arrive already sorted. */
  sort?: StreamSort | null;
  /** Sorts by a column (headers are plain labels without it). */
  onSort?: (column: SortColumn) => void;
}) {
  const header = (
    column: SortColumn,
    label: string,
    className: string,
    options: { align?: "left" | "right"; title?: string } = {},
  ) =>
    onSort ? (
      <SortHeader
        column={column}
        sort={sort}
        onSort={onSort}
        align={options.align}
        className={className}
        title={options.title}
      >
        {label}
      </SortHeader>
    ) : (
      <th
        scope="col"
        className={cn(th, options.align === "right" && "text-right", className)}
        title={options.title}
      >
        {label}
      </th>
    );
  return (
    // Framed and scrolled by the Overview page's fixed-height pane. The header stays in view while
    // rows scroll: it sits above the rows' action buttons (z-10) and draws its rule as a shadow,
    // because a sticky header's own border scrolls away with border-collapse.
    <div>
      <table aria-label="Activity" className="w-full table-fixed border-collapse text-xs">
        <thead className="sticky top-0 z-20 bg-card shadow-[inset_0_-1px_0_var(--color-border)]">
          <tr>
            {header("name", "Name", "")}
            {header("kind", "Kind", "w-[5.25rem]")}
            {header("state", "State", "w-24")}
            {header("in", "In", "w-[4.75rem]", {
              align: "right",
              title: "Swarm download, or producer ingest for a broadcast",
            })}
            {header("out", "Out", "w-[4.75rem]", { align: "right", title: "Upload to peers" })}
            {header("peers", "Peers", "w-16", { align: "right", title: "Upstream (served)" })}
            {header("viewers", "Viewers", "w-16", { align: "right" })}
            {header("outputs", "Outputs", cn("w-16", WIDE))}
            {header("bitrate", "Bitrate", cn("w-[4.75rem]", WIDE), {
              align: "right",
              title: "Advertised bitrate",
            })}
            {header("buffer", "Buffer", "w-[5.5rem]")}
            {header("lag", "Behind live", "w-16", { align: "right" })}
            <th scope="col" className={cn(th, "w-[6.5rem]")}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((item) => {
            const name = activityName(item);
            const selected = item.key === selectedKey;
            const stale = item.kind === "played" && item.row.stale;
            const played = item.kind === "played" ? item.row : null;
            const status = played?.status ?? null;
            const bitrate = played
              ? (status?.metadata?.bitrate ?? played.entry.metadata.bitrate)
              : null;
            return (
              <tr
                key={item.key}
                data-row={item.key}
                data-kind={item.kind}
                data-stream={played ? item.key : undefined}
                data-selected={selected || undefined}
                data-stale={stale || undefined}
                title={
                  stale ? "Last known state: the engine did not answer the last check" : undefined
                }
                className={cn(
                  "relative border-b last:border-b-0 hover:bg-accent/40",
                  selected && "bg-accent/60 hover:bg-accent/60",
                  stale && "opacity-50",
                )}
              >
                <td className="px-2 py-2">
                  <button
                    type="button"
                    data-row-select
                    aria-pressed={selected}
                    onClick={() => onSelect(item.key)}
                    onKeyDown={moveFocus}
                    className="block w-full min-w-0 rounded-sm text-left outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                  >
                    <span className="block truncate text-sm font-medium">{name}</span>
                    <span
                      className={cn(
                        "block truncate text-[11px] text-muted-foreground",
                        played && "font-mono",
                      )}
                    >
                      {activitySubtitle(item)}
                    </span>
                  </button>
                </td>
                <td className="px-2 py-2">
                  <KindPill kind={item.kind} />
                </td>
                <td className="px-2 py-2">
                  <StatePill badge={activityBadge(item)} />
                </td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {formatRate(activityIn(item))}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {formatRate(activityOut(item))}
                </td>
                <td className={cn(td, "text-right tabular-nums")} title={peersTitle(item)}>
                  {peersText(item)}
                </td>
                <td className={cn(td, "text-right tabular-nums")}>{played?.entry.clients}</td>
                <td
                  className={cn(td, WIDE, !status?.outputs?.length && "text-muted-foreground")}
                  title={
                    played ? (outputsText(status) ?? "Not reported by this engine") : undefined
                  }
                >
                  {played ? (outputsText(status) ?? NONE) : null}
                </td>
                <td className={cn(td, WIDE, "text-right tabular-nums")}>
                  {played ? formatBitrate(bitrate) : null}
                </td>
                <td className="px-2 py-2">{played ? <BufferBar ms={status?.bufferMs} /> : null}</td>
                <td className={cn(td, "text-right tabular-nums")}>
                  {played ? formatLag(status?.lag) : null}
                </td>
                <td className="px-1 py-1">
                  {played ? (
                    <StreamActions
                      name={name}
                      stream={played.entry}
                      onKill={() => onKill(played)}
                      onCast={onCast && canCast(played) ? () => onCast(played) : undefined}
                      className="relative z-10"
                    />
                  ) : (
                    <div className="relative z-10 flex items-center gap-1">
                      <ManageBroadcastLink name={name} />
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
