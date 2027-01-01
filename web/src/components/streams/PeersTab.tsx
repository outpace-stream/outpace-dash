import { useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, TriangleAlert } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { CountryFlag, CountryProvider, GeoAttribution } from "@/components/CountryFlag";
import { Pill } from "@/components/Pill";
import { Message } from "@/components/streams/detail-parts";
import { NativeSelect } from "@/components/ui/native-select";
import { formatBytes, formatCount, formatMs, formatRate, NONE } from "@/lib/format";
import { LIST_INTERVAL_MS, peersKey, SELECTED_INTERVAL_MS, type StreamRow } from "@/lib/monitor";
import {
  DEFAULT_SORT,
  formatClient,
  formatDelivery,
  formatPercent,
  formatTimeouts,
  formatWindow,
  nextSort,
  type Peer,
  type PeerSort,
  parsePeers,
  peerFlags,
  type SortKey,
  sortPeers,
  sourceLabel,
} from "@/lib/peers";
import { TVBUS_NETWORK } from "@/lib/play/selector";
import { fetchStreamRoute } from "@/lib/stream-route";
import { cn } from "@/lib/utils";

export { peersKey };

export type PeersAnswer =
  | { state: "peers"; peers: Peer[] }
  /** The engine predates the peers route. */
  | { state: "unsupported" }
  /** The stream stopped between the list poll and this one. */
  | { state: "ended" };

/** Fetches one stream's peers; a bare 404 is read as `fetchStreamRoute` explains. */
export async function fetchPeers(
  engineId: string,
  network: string,
  id: string,
  signal?: AbortSignal,
): Promise<PeersAnswer> {
  const answer = await fetchStreamRoute(engineId, network, id, "peers", { signal });
  return answer.state === "ok" ? { state: "peers", peers: parsePeers(answer.body) } : answer;
}

const text = (value: string | null) => value ?? NONE;

function origin(peer: Peer): string {
  const direction = peer.direction === "in" ? "in" : peer.direction === "out" ? "out" : null;
  const source = sourceLabel(peer.source);
  return [direction, source].filter(Boolean).join(" · ") || NONE;
}

function distance(peer: Peer): string {
  if (peer.distanceFromSource === null) return NONE;
  return peer.distanceFromSource === 0 ? "source" : String(peer.distanceFromSource);
}

export function AddressText({
  peer,
  hiddenTitle = "Private peer mode hides peer addresses",
}: {
  peer: Peer;
  hiddenTitle?: string;
}) {
  return peer.address === null ? (
    <span className="text-muted-foreground" title={hiddenTitle}>
      hidden
    </span>
  ) : (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <CountryFlag address={peer.address} />
      <span className="truncate font-mono" title={peer.address}>
        {peer.address}
      </span>
    </span>
  );
}

export function Flags({ peer, words = false }: { peer: Peer; words?: boolean }) {
  const flags = peerFlags(peer);
  if (flags.length === 0) return <span className="text-muted-foreground">{NONE}</span>;
  return (
    <span
      className={cn("inline-flex flex-wrap gap-1", !words && "font-mono")}
      title={flags.map((flag) => flag.label).join(", ")}
    >
      {flags.map((flag) =>
        words ? (
          <Pill
            key={flag.code}
            data-flag={flag.code}
            tone={flag.tone ?? "muted"}
            className="px-1.5"
          >
            {flag.label}
          </Pill>
        ) : (
          <span
            key={flag.code}
            data-flag={flag.code}
            className={cn(
              flag.tone === "ok" && "text-success",
              flag.tone === "muted" && "text-muted-foreground",
            )}
          >
            {flag.code}
          </span>
        ),
      )}
    </span>
  );
}

/** The warning a silent peer carries: an icon and words, so it does not rest on color. */
function Timeouts({ peer }: { peer: Peer }) {
  const label = formatTimeouts(peer);
  if (label === null) return null;
  return (
    <span
      className="inline-flex items-center gap-1 text-warning"
      title="Requests in a row this peer let time out without sending anything new"
    >
      <TriangleAlert aria-hidden className="size-3 shrink-0" />
      {label}
    </span>
  );
}

interface Column {
  key: SortKey;
  label: string;
  title?: string;
  numeric?: boolean;
  /**
   * Low-priority columns appear only once the table's container is wide enough for them, so a
   * narrow desktop window or wide fallback fonts drop them instead of scrolling the table. The
   * class strings are written out in full so Tailwind generates them.
   */
  show?: string;
}

const COLUMNS: Column[] = [
  { key: "address", label: "Peer" },
  { key: "origin", label: "Origin", title: "Direction and how the address was learned" },
  {
    key: "distance",
    label: "Hops",
    title: "Hops from the broadcaster",
    numeric: true,
    show: "hidden @min-[1010px]:table-cell",
  },
  {
    key: "window",
    label: "Window",
    title: "Pieces the peer advertises",
    numeric: true,
    show: "hidden @min-[1130px]:table-cell",
  },
  {
    key: "has",
    label: "Has",
    title: "Share of the pieces the engine is requesting that the peer has",
    numeric: true,
  },
  {
    key: "delivery",
    label: "Delivery",
    title: "Average time from requesting a piece to having it, and timeouts since the last chunk",
    numeric: true,
  },
  { key: "downloadRate", label: "Down", numeric: true },
  { key: "uploadRate", label: "Up", numeric: true },
  { key: "downloaded", label: "Downloaded", numeric: true },
  { key: "uploaded", label: "Uploaded", numeric: true, show: "hidden @min-[930px]:table-cell" },
  { key: "connected", label: "Connected", numeric: true, show: "hidden @min-[850px]:table-cell" },
];

const showClass = (key: SortKey) => COLUMNS.find((column) => column.key === key)?.show;

const th = "px-2 py-2 font-medium text-muted-foreground whitespace-nowrap";
const td = "px-2 py-1.5 whitespace-nowrap";

function PeersTable({
  peers,
  sort,
  onSort,
}: {
  peers: Peer[];
  sort: PeerSort;
  onSort: (key: SortKey) => void;
}) {
  return (
    // Columns drop by priority as the container narrows (see `Column.show`); long text truncates
    // with a title. Sideways scrolling is a last resort and never scrolls the page. Vertically the
    // wrapper scrolls inside the detail's tab panel with the header kept in view (its rule is a
    // shadow, because a sticky header's own border scrolls away with border-collapse).
    <div className="@container max-h-full min-h-0 overflow-auto">
      <table aria-label="Peers" className="w-full border-collapse text-xs">
        <thead className="sticky top-0 z-10 bg-card shadow-[inset_0_-1px_0_var(--color-border)]">
          <tr>
            {COLUMNS.slice(0, 2).map((column) => (
              <PeerSortHeader key={column.key} column={column} sort={sort} onSort={onSort} />
            ))}
            <th scope="col" className={cn(th, "text-left")} title="Choke and interest flags">
              Flags
            </th>
            {COLUMNS.slice(2).map((column) => (
              <PeerSortHeader key={column.key} column={column} sort={sort} onSort={onSort} />
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {peers.map((peer, index) => (
            <tr key={peer.address ?? index} className="tabular-nums">
              <td className={cn(td, "max-w-40")}>
                <div className="truncate">
                  <AddressText peer={peer} />
                </div>
                <div
                  className="truncate text-[11px] text-muted-foreground"
                  title={formatClient(peer) ?? undefined}
                >
                  {formatClient(peer) ?? "client unknown"}
                </div>
              </td>
              <td className={cn(td, "max-w-32")}>
                <div className="truncate" title={origin(peer)}>
                  {origin(peer)}
                </div>
              </td>
              <td className={td}>
                <Flags peer={peer} />
              </td>
              <td className={cn(td, "text-right", showClass("distance"))}>{distance(peer)}</td>
              <td className={cn(td, "text-right", showClass("window"))}>
                {text(formatWindow(peer))}
              </td>
              <td className={cn(td, "text-right")}>{text(formatPercent(peer.hasPercent))}</td>
              <td className={cn(td, "text-right")}>
                <div>{formatDelivery(peer.deliveryMs)}</div>
                <div className="text-[11px]">
                  <Timeouts peer={peer} />
                </div>
              </td>
              <td className={cn(td, "text-right")}>{formatRate(peer.downloadRate)}</td>
              <td className={cn(td, "text-right")}>{formatRate(peer.uploadRate)}</td>
              <td className={cn(td, "text-right")}>{formatBytes(peer.downloaded)}</td>
              <td className={cn(td, "text-right", showClass("uploaded"))}>
                {formatBytes(peer.uploaded)}
              </td>
              <td className={cn(td, "text-right", showClass("connected"))}>
                {formatMs(peer.connectedMs)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A peer table's sortable column header. */
export function PeerSortHeader({
  column,
  sort,
  onSort,
}: {
  column: { key: SortKey; label: string; numeric?: boolean; show?: string; title?: string };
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
      title={column.title}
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

/** A label and its value in a peer's card. */
export function CardField({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex min-w-0 justify-between gap-2">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right tabular-nums">{value}</dd>
    </div>
  );
}

function PeerCards({ peers }: { peers: Peer[] }) {
  return (
    <ul aria-label="Peers" className="flex min-w-0 flex-col divide-y">
      {peers.map((peer, index) => (
        <li key={peer.address ?? index} className="flex min-w-0 flex-col gap-1.5 py-2">
          <div className="flex min-w-0 items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">
              <AddressText peer={peer} />
            </span>
            <span className="shrink-0 text-xs tabular-nums">
              <span className="text-success">↓ {formatRate(peer.downloadRate)}</span>{" "}
              <span className="text-muted-foreground">↑ {formatRate(peer.uploadRate)}</span>
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <Flags peer={peer} words />
            <Timeouts peer={peer} />
          </div>
          <dl className="grid grid-cols-1 gap-x-4 gap-y-0.5 text-xs min-[400px]:grid-cols-2">
            <CardField label="Origin" value={origin(peer)} />
            <CardField label="Client" value={text(formatClient(peer))} />
            <CardField label="Hops" value={distance(peer)} />
            <CardField label="Window" value={text(formatWindow(peer))} />
            <CardField label="Has" value={text(formatPercent(peer.hasPercent))} />
            <CardField label="Delivery" value={formatDelivery(peer.deliveryMs)} />
            <CardField label="Timeouts" value={formatCount(peer.unansweredTimeouts)} />
            <CardField label="Connected" value={formatMs(peer.connectedMs)} />
            <CardField label="Downloaded" value={formatBytes(peer.downloaded)} />
            <CardField label="Uploaded" value={formatBytes(peer.uploaded)} />
          </dl>
        </li>
      ))}
    </ul>
  );
}

const SORT_OPTIONS: { key: SortKey; label: string }[] = [
  { key: "downloadRate", label: "Download rate" },
  { key: "uploadRate", label: "Upload rate" },
  { key: "downloaded", label: "Downloaded" },
  { key: "uploaded", label: "Uploaded" },
  { key: "has", label: "Has" },
  { key: "delivery", label: "Delivery time" },
  { key: "window", label: "Window" },
  { key: "connected", label: "Connected" },
  { key: "distance", label: "Hops" },
  { key: "origin", label: "Origin" },
  { key: "address", label: "Address" },
];

function SortSelect({ sort, onChange }: { sort: PeerSort; onChange: (sort: PeerSort) => void }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 text-xs">
      <label htmlFor={id} className="text-muted-foreground">
        Sort by
      </label>
      <NativeSelect
        id={id}
        value={`${sort.key}:${sort.direction}`}
        onChange={(event) => {
          const [key, direction] = event.target.value.split(":");
          onChange({ key: key as SortKey, direction: direction === "asc" ? "asc" : "desc" });
        }}
        size="sm"
      >
        {SORT_OPTIONS.flatMap((option) => [
          <option key={`${option.key}:desc`} value={`${option.key}:desc`}>
            {option.label}, high to low
          </option>,
          <option key={`${option.key}:asc`} value={`${option.key}:asc`}>
            {option.label}, low to high
          </option>,
        ])}
      </NativeSelect>
    </div>
  );
}

/**
 * The Peers tab: mounted only while selected (Radix unmounts inactive tabs), so it polls only
 * then, at the selected stream's cadence, and not while the browser tab is hidden. While the
 * stream is live on the event feed its peers arrive there (into the same cache entry) and the
 * tab does not poll.
 */
export function PeersTab({ row }: { row: StreamRow }) {
  const [sort, setSort] = useState<PeerSort>(DEFAULT_SORT);
  const { engineId, network, id } = row.entry;
  const ended = row.status === null;
  const query = useQuery({
    queryKey: peersKey(engineId, network, id),
    queryFn: ({ signal }) => fetchPeers(engineId, network, id, signal),
    enabled: !ended && !row.stale && !row.live,
    // Unsupported latches; an ended stream is checked again at the list's pace, in case the
    // stream restarts before the list poll drops it.
    refetchInterval: (q) => {
      const state = q.state.data?.state;
      if (state === "unsupported") return false;
      return state === "ended" ? LIST_INTERVAL_MS : SELECTED_INTERVAL_MS;
    },
    retry: false,
  });

  if (ended || query.data?.state === "ended") return <Message>This stream has ended.</Message>;
  if (query.data?.state === "unsupported") {
    return (
      <div data-testid="peers-unsupported" className="text-sm">
        <p className="font-medium">Peers are not supported by this engine</p>
        <p className="text-muted-foreground">
          The per-peer list (<code className="font-mono">/streams/…/peers</code>) needs a newer
          Outpace engine.
        </p>
      </div>
    );
  }
  if (query.error && !query.data) {
    return <Message>Peers unavailable: {query.error.message}</Message>;
  }
  if (query.data?.state !== "peers") return <Message>Loading peers…</Message>;

  const peers = sortPeers(query.data.peers, sort);
  // Such an engine still counts them in the status.
  if (peers.length === 0 && network === TVBUS_NETWORK && row.status?.peers) {
    return <Message>Engines before v1.9.0 do not list the peers of TVBus streams.</Message>;
  }
  if (peers.length === 0) {
    return <Message>No peers connected{row.status?.phase === "playing" ? "" : " yet"}.</Message>;
  }
  const hidden = peers.every((peer) => peer.address === null);
  return (
    <CountryProvider addresses={peers.map((peer) => peer.address)}>
      {/* On desktop the table fills the tab panel's height and scrolls itself, so its header stays. */}
      <div
        className="flex min-w-0 flex-col gap-2 xl:h-full xl:min-h-0"
        data-peer-count={peers.length}
      >
        {query.error ? (
          <p className="text-xs text-warning">Last refresh failed: {query.error.message}</p>
        ) : null}
        <div className="hidden min-h-0 xl:flex xl:flex-col">
          <PeersTable peers={peers} sort={sort} onSort={(key) => setSort(nextSort(sort, key))} />
        </div>
        <div className="flex min-w-0 flex-col gap-2 xl:hidden">
          <SortSelect sort={sort} onChange={setSort} />
          <PeerCards peers={peers} />
        </div>
        <p className="text-xs text-muted-foreground">
          {hidden
            ? "Addresses are hidden: this engine runs in private peer mode. "
            : "Peer addresses are visible to anyone who can reach the engine's API. "}
          Rates are bytes per second over the last few seconds.{" "}
          <span className="xl:hidden">
            Delivery is the average time from requesting a piece to having it; timeouts are requests
            in a row without an answer.{" "}
          </span>
          Flags: D downloading, d choked by the peer, U uploading, u peer interested but choked by
          us, S the broadcaster. <GeoAttribution />
        </p>
      </div>
    </CountryProvider>
  );
}
