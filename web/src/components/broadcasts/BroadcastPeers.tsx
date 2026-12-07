import { ArrowDown, ArrowUp } from "lucide-react";
import { type ReactNode, useState } from "react";

import { ErrorText } from "@/components/broadcasts/dialogs";
import { useBroadcastPeers } from "@/components/broadcasts/queries";
import { CountryProvider, GeoAttribution } from "@/components/CountryFlag";
import { SortPicker, type SortPickerOption } from "@/components/SortPicker";
import { AddressText, Flags } from "@/components/streams/PeersTab";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type Broadcast, describeError } from "@/lib/broadcasts";
import { formatBytes, formatMs, formatRate } from "@/lib/format";
import {
  formatClient,
  nextSort,
  type Peer,
  type PeerSort,
  type SortKey,
  sortPeers,
} from "@/lib/peers";
import { cn } from "@/lib/utils";

/** Served peers only upload, so the busiest upload comes first. */
const DEFAULT_SORT: PeerSort = { key: "uploadRate", direction: "desc" };

const COLUMNS: { key: SortKey; label: string; numeric?: boolean; show?: string }[] = [
  { key: "address", label: "Peer" },
  { key: "uploadRate", label: "Up", numeric: true },
  { key: "uploaded", label: "Uploaded", numeric: true },
  { key: "connected", label: "Connected", numeric: true, show: "hidden min-[480px]:table-cell" },
];

const PICKER_OPTIONS: SortPickerOption<SortKey>[] = [
  { key: "uploadRate", label: "Upload rate", kind: "number" },
  { key: "uploaded", label: "Uploaded", kind: "number" },
  { key: "connected", label: "Connected", kind: "number" },
  { key: "address", label: "Address", kind: "text" },
];

const th = "px-2 py-1.5 font-medium text-muted-foreground whitespace-nowrap";
const td = "px-2 py-1.5 whitespace-nowrap";

function SortHeader({
  column,
  sort,
  onSort,
}: {
  column: (typeof COLUMNS)[number];
  sort: PeerSort;
  onSort: (key: SortKey) => void;
}) {
  const active = sort.key === column.key;
  const Arrow = sort.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}
      className={cn(th, column.numeric ? "text-right" : "text-left", column.show)}
    >
      <button
        type="button"
        onClick={() => onSort(column.key)}
        className={cn(
          "inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring",
          active && "text-foreground",
          column.numeric && "flex-row-reverse",
        )}
      >
        {column.label}
        {active ? <Arrow aria-hidden className="size-3" /> : <span className="size-3" />}
      </button>
    </th>
  );
}

const HIDDEN_TITLE = "Not reported: private peer mode, or an IPv6 peer";

/** Sortable table from the `sm` breakpoint up; cards take over on phones. */
function ServedTable({
  peers,
  sort,
  onSort,
}: {
  peers: Peer[];
  sort: PeerSort;
  onSort: (key: SortKey) => void;
}) {
  const [first, ...rest] = COLUMNS;
  return (
    <div className="hidden max-h-[50dvh] min-h-0 overflow-auto rounded-lg border sm:block">
      <table aria-label="Served peers" className="w-full border-collapse text-xs">
        <thead className="sticky top-0 z-10 bg-popover shadow-[inset_0_-1px_0_var(--color-border)]">
          <tr>
            {first ? <SortHeader column={first} sort={sort} onSort={onSort} /> : null}
            <th scope="col" className={cn(th, "text-left")} title="Choke and interest flags">
              Flags
            </th>
            {rest.map((column) => (
              <SortHeader key={column.key} column={column} sort={sort} onSort={onSort} />
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {peers.map((peer, index) => (
            <tr key={peer.address ?? `hidden-${index}`} className="tabular-nums">
              <td className={cn(td, "max-w-44")}>
                <div className="truncate">
                  <AddressText peer={peer} hiddenTitle={HIDDEN_TITLE} />
                </div>
                <div
                  className="truncate text-[11px] text-muted-foreground"
                  title={formatClient(peer) ?? undefined}
                >
                  {formatClient(peer) ?? "client unknown"}
                </div>
              </td>
              <td className={td}>
                <Flags peer={peer} />
              </td>
              <td className={cn(td, "text-right")}>{formatRate(peer.uploadRate)}</td>
              <td className={cn(td, "text-right")}>{formatBytes(peer.uploaded)}</td>
              <td className={cn(td, "text-right", COLUMNS[3]?.show)}>
                {formatMs(peer.connectedMs)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CardField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 justify-between gap-2">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right tabular-nums">{value}</dd>
    </div>
  );
}

function ServedCards({ peers }: { peers: Peer[] }) {
  return (
    <ul
      aria-label="Served peers"
      className="flex max-h-[50dvh] min-w-0 flex-col divide-y overflow-y-auto rounded-lg border"
    >
      {peers.map((peer, index) => (
        <li
          key={peer.address ?? `hidden-${index}`}
          className="flex min-w-0 flex-col gap-1 px-3 py-2"
        >
          <div className="flex min-w-0 items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">
              <AddressText peer={peer} hiddenTitle={HIDDEN_TITLE} />
            </span>
            <span className="shrink-0 text-xs tabular-nums">↑ {formatRate(peer.uploadRate)}</span>
          </div>
          <Flags peer={peer} words />
          <dl className="grid grid-cols-1 gap-y-0.5 text-xs">
            <CardField label="Client" value={formatClient(peer) ?? "unknown"} />
            <CardField label="Uploaded" value={formatBytes(peer.uploaded)} />
            <CardField label="Connected" value={formatMs(peer.connectedMs)} />
          </dl>
        </li>
      ))}
    </ul>
  );
}

function Message({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p data-testid={testId} className="text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** The served-peer list of one broadcast, polled every 2 seconds while shown. */
export function BroadcastPeersPanel({
  engineId,
  broadcast,
}: {
  engineId: string;
  broadcast: Broadcast;
}) {
  const query = useBroadcastPeers(engineId, broadcast.name);
  const [sort, setSort] = useState<PeerSort>(DEFAULT_SORT);
  if (query.error && !query.data) {
    return <ErrorText>Peers unavailable: {describeError(query.error)}</ErrorText>;
  }
  if (!query.data) return <Message>Loading peers…</Message>;
  if (query.data.kind === "unsupported") {
    return (
      <Message testId="broadcast-peers-unsupported">
        This engine doesn't report the peers of a broadcast. Update it to a release with{" "}
        <code className="font-mono">GET /broadcast/{"{name}"}/peers</code>.
      </Message>
    );
  }
  if (query.data.kind === "gone") return <Message>This broadcast no longer exists.</Message>;
  const peers = sortPeers(query.data.peers, sort);
  if (peers.length === 0) {
    return (
      <Message testId="broadcast-peers-empty">
        No peers are fetching this broadcast from the engine right now.
      </Message>
    );
  }
  const hidden = peers.some((peer) => peer.address === null);
  return (
    <CountryProvider addresses={peers.map((peer) => peer.address)}>
      <div className="flex min-w-0 flex-col gap-2" data-peer-count={peers.length}>
        {query.error ? (
          <p className="text-xs text-warning">Last refresh failed: {describeError(query.error)}</p>
        ) : null}
        <ServedTable peers={peers} sort={sort} onSort={(key) => setSort(nextSort(sort, key))} />
        <div className="flex min-w-0 flex-col gap-2 sm:hidden">
          <SortPicker options={PICKER_OPTIONS} sort={sort} onChange={setSort} />
          <ServedCards peers={peers} />
        </div>
        <p className="text-xs text-muted-foreground">
          {hidden
            ? "Hidden addresses are IPv6 peers, or every peer in private peer mode: the engine reports neither. "
            : ""}
          Rates are bytes per second over the last few seconds. Flags: U uploading, u peer
          interested but choked by us; a peer without flags is connected but not asking for pieces.{" "}
          <GeoAttribution />
        </p>
      </div>
    </CountryProvider>
  );
}

/** The peers an engine serves one broadcast to, refreshed every 2 seconds while open. */
export function BroadcastPeersDialog({
  engineId,
  broadcast,
  onClose,
}: {
  engineId: string;
  broadcast: Broadcast;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Peers: {broadcast.name}</DialogTitle>
          <DialogDescription>
            Peers downloading this broadcast directly from the engine. Viewers further down the
            swarm, who get it from these peers, are not listed.
          </DialogDescription>
        </DialogHeader>
        <BroadcastPeersPanel engineId={engineId} broadcast={broadcast} />
        <DialogFooter>
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
