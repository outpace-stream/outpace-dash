import { ArrowDown, ArrowUp, ChevronsUpDown, MoreHorizontalIcon, Trash2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { BroadcastPills, CopyValue, SourceNote } from "@/components/broadcasts/parts";
import { SortPicker } from "@/components/SortPicker";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  BROADCAST_SORT_OPTIONS,
  type BroadcastSort,
  type BroadcastSortColumn,
} from "@/lib/broadcast-sort";
import type { Broadcast } from "@/lib/broadcasts";
import { formatBytes, formatMs, formatRate, NONE } from "@/lib/format";
import { cn } from "@/lib/utils";

export type BroadcastAction =
  | "ingest"
  | "peers"
  | "set-source"
  | "replace-source"
  | "stop-source"
  | "key-name"
  | "register"
  | "delete";

export function ActionsMenu({
  broadcast,
  onAction,
  inlineDelete = false,
}: {
  broadcast: Broadcast;
  onAction: (action: BroadcastAction, broadcast: Broadcast) => void;
  /** The row shows its own Delete button, so the menu leaves it out. */
  inlineDelete?: boolean;
}) {
  const act = (action: BroadcastAction) => () => onAction(action, broadcast);
  return (
    // Not modal: a dialog opened from an item must not inherit the menu's pointer lock.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={`Actions for ${broadcast.name}`}
        >
          <MoreHorizontalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onSelect={act("ingest")}>Ingest URLs</DropdownMenuItem>
        <DropdownMenuItem onSelect={act("peers")}>Peers</DropdownMenuItem>
        {broadcast.source ? (
          <>
            <DropdownMenuItem onSelect={act("replace-source")}>
              Replace pull source
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={act("stop-source")}>Stop pull source</DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem onSelect={act("set-source")}>Set pull source</DropdownMenuItem>
        )}
        {broadcast.keyName ? (
          <DropdownMenuItem onSelect={act("key-name")}>Key name</DropdownMenuItem>
        ) : null}
        {broadcast.catalog === "off" || broadcast.catalog === "disabled" ? (
          <DropdownMenuItem disabled={broadcast.catalog === "disabled"} onSelect={act("register")}>
            {broadcast.catalog === "disabled" ? "Register (private mode)" : "Register in catalog"}
          </DropdownMenuItem>
        ) : null}
        {inlineDelete ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={act("delete")}>
              Delete
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * How many peers the engine serves the broadcast to, as a button opening the peer list; a dash
 * when the engine doesn't report it.
 */
export function PeerCount({
  broadcast,
  onAction,
}: {
  broadcast: Broadcast;
  onAction: (action: BroadcastAction, broadcast: Broadcast) => void;
}) {
  if (broadcast.peers === null) {
    return (
      <span className="text-muted-foreground" title="This engine doesn't report served peers">
        {NONE}
      </span>
    );
  }
  const noun = broadcast.peers === 1 ? "peer" : "peers";
  return (
    <button
      type="button"
      onClick={() => onAction("peers", broadcast)}
      aria-label={`${broadcast.peers} ${noun} on ${broadcast.name}. Show peers`}
      className="rounded tabular-nums underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      {broadcast.peers}
    </button>
  );
}

/** Opens the type-the-name delete confirmation. */
export function DeleteButton({
  broadcast,
  onAction,
}: {
  broadcast: Broadcast;
  onAction: (action: BroadcastAction, broadcast: Broadcast) => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-8 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
      aria-label={`Delete ${broadcast.name}`}
      onClick={() => onAction("delete", broadcast)}
    >
      <Trash2Icon aria-hidden />
      Delete
    </Button>
  );
}

/** How long the current producer has been attached, or nothing when idle or not reported. */
export function Uptime({ broadcast }: { broadcast: Broadcast }) {
  if (broadcast.ingestingMs === null) return null;
  return (
    <p className="text-xs text-muted-foreground" title="Since the current producer attached">
      Up <span className="tabular-nums">{formatMs(broadcast.ingestingMs)}</span>
    </p>
  );
}

function TrafficLine({
  direction,
  rate,
  total,
}: {
  direction: "down" | "up";
  rate: number | null;
  total: number | null;
}) {
  const Icon = direction === "down" ? ArrowDown : ArrowUp;
  const label = direction === "down" ? "Ingest" : "Upload";
  return (
    <div
      className="flex min-w-0 items-center gap-1.5 tabular-nums"
      title={direction === "down" ? "Received from producers" : "Served to peers"}
    >
      <Icon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
      <span className="sr-only">{label}</span>
      <span className="whitespace-nowrap">{formatRate(rate)}</span>
      <span className="truncate text-xs text-muted-foreground">{formatBytes(total)}</span>
    </div>
  );
}

/**
 * Ingest (down) and upload rates with their totals since the broadcast loaded; dashes from an
 * engine that doesn't report them.
 */
export function TrafficStats({ broadcast }: { broadcast: Broadcast }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" data-testid="broadcast-traffic">
      <TrafficLine direction="down" rate={broadcast.ingestRate} total={broadcast.ingested} />
      <TrafficLine direction="up" rate={broadcast.uploadRate} total={broadcast.uploaded} />
    </div>
  );
}

interface ListProps {
  /** Already in `sort` order. */
  broadcasts: Broadcast[];
  onAction: (action: BroadcastAction, broadcast: Broadcast) => void;
  sort: BroadcastSort;
}

function SortHeader({
  column,
  sort,
  onSort,
  align = "left",
  className,
  title,
  children,
}: {
  column: BroadcastSortColumn;
  sort: BroadcastSort;
  onSort: (column: BroadcastSortColumn) => void;
  align?: "left" | "right";
  className?: string;
  title?: string;
  children: ReactNode;
}) {
  const active = sort.column === column;
  const Icon = !active ? ChevronsUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
      className={cn("p-0 font-medium", className)}
      title={title}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          "group flex w-full min-w-0 items-center gap-1 px-3 py-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          align === "right" && "flex-row-reverse text-right",
          active && "text-foreground",
        )}
      >
        <span className="min-w-0">{children}</span>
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

/** Desktop table; hidden below the `md` breakpoint, where cards take over. */
export function BroadcastTable({
  broadcasts,
  onAction,
  sort,
  onSort,
}: ListProps & { onSort: (column: BroadcastSortColumn) => void }) {
  return (
    <div className="hidden overflow-hidden rounded-lg border md:block">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Broadcasts</caption>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <SortHeader column="name" sort={sort} onSort={onSort} className="w-[15%]">
              Name
            </SortHeader>
            <SortHeader
              column="status"
              sort={sort}
              onSort={onSort}
              title="Ingesting broadcasts first, then by producer"
            >
              Status
            </SortHeader>
            <th
              scope="col"
              className="w-[15%] px-3 py-2 font-medium"
              title="Ingest (down) and upload rates, with totals since the broadcast loaded"
            >
              Traffic
            </th>
            <SortHeader
              column="peers"
              sort={sort}
              onSort={onSort}
              align="right"
              className="w-[7%]"
              title="Peers connected to the engine for this broadcast"
            >
              Peers
            </SortHeader>
            <th scope="col" className="w-[36%] px-3 py-2 font-medium">
              Content id
            </th>
            <th scope="col" className="w-32 px-3 py-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {broadcasts.map((broadcast) => (
            <tr key={broadcast.name} className="border-t align-top" data-broadcast={broadcast.name}>
              <td className="px-3 py-2.5">
                <div className="truncate font-medium" title={broadcast.name}>
                  {broadcast.name}
                </div>
              </td>
              <td className="px-3 py-2.5">
                <div className="flex flex-col gap-1">
                  <BroadcastPills broadcast={broadcast} />
                  <Uptime broadcast={broadcast} />
                  <SourceNote source={broadcast.source} />
                </div>
              </td>
              <td className="px-3 py-2.5">
                <TrafficStats broadcast={broadcast} />
              </td>
              <td className="px-3 py-2.5 text-right">
                <PeerCount broadcast={broadcast} onAction={onAction} />
              </td>
              <td className="px-3 py-2.5">
                {broadcast.contentId ? (
                  <CopyValue
                    value={broadcast.contentId}
                    label={`Copy content id of ${broadcast.name}`}
                  />
                ) : (
                  <span className="text-muted-foreground">{NONE}</span>
                )}
                {broadcast.catalogContentId ? (
                  <div className="mt-1 flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
                    <span>Catalog</span>
                    <CopyValue
                      value={broadcast.catalogContentId}
                      label={`Copy catalog content id of ${broadcast.name}`}
                    />
                  </div>
                ) : null}
                {broadcast.keyName ? (
                  <div className="mt-1 flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
                    <span>Key name</span>
                    <CopyValue
                      value={broadcast.keyName}
                      label={`Copy key name of ${broadcast.name}`}
                    />
                  </div>
                ) : null}
              </td>
              <td className="px-2 py-1.5">
                <div className="flex items-center justify-end gap-1">
                  <DeleteButton broadcast={broadcast} onAction={onAction} />
                  <ActionsMenu broadcast={broadcast} onAction={onAction} inlineDelete />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Phone cards; hidden from the `md` breakpoint up. */
export function BroadcastCards({
  broadcasts,
  onAction,
  sort,
  onSortChange,
}: ListProps & { onSortChange: (sort: BroadcastSort) => void }) {
  return (
    <div className="flex flex-col gap-3 md:hidden">
      <SortPicker
        options={[...BROADCAST_SORT_OPTIONS]}
        sort={{ key: sort.column, direction: sort.direction }}
        onChange={(next) => onSortChange({ column: next.key, direction: next.direction })}
      />
      <ul className="flex flex-col gap-3" aria-label="Broadcasts">
        {broadcasts.map((broadcast) => (
          <li
            key={broadcast.name}
            data-broadcast={broadcast.name}
            className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-3"
          >
            <div className="flex min-w-0 items-start justify-between gap-2">
              <h3 className="min-w-0 truncate pt-1 font-medium" title={broadcast.name}>
                {broadcast.name}
              </h3>
              <ActionsMenu broadcast={broadcast} onAction={onAction} />
            </div>
            <BroadcastPills broadcast={broadcast} />
            <SourceNote source={broadcast.source} />
            <div className="flex min-w-0 items-center justify-between gap-2 text-sm">
              <span className="text-xs text-muted-foreground">Peers</span>
              <PeerCount broadcast={broadcast} onAction={onAction} />
            </div>
            {broadcast.ingestingMs !== null ? (
              <div className="flex min-w-0 items-center justify-between gap-2 text-sm">
                <span className="text-xs text-muted-foreground">Uptime</span>
                <span className="tabular-nums">{formatMs(broadcast.ingestingMs)}</span>
              </div>
            ) : null}
            <div className="flex min-w-0 items-start justify-between gap-2 text-sm">
              <span className="text-xs text-muted-foreground">Traffic</span>
              <TrafficStats broadcast={broadcast} />
            </div>
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">Content id</span>
              <CopyValue
                value={broadcast.contentId}
                label={`Copy content id of ${broadcast.name}`}
              />
            </div>
            {broadcast.catalogContentId ? (
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">Catalog content id</span>
                <CopyValue
                  value={broadcast.catalogContentId}
                  label={`Copy catalog content id of ${broadcast.name}`}
                />
              </div>
            ) : null}
            {broadcast.keyName ? (
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-xs text-muted-foreground">Key name</span>
                <CopyValue value={broadcast.keyName} label={`Copy key name of ${broadcast.name}`} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
