import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useRef } from "react";
import { Message, Unsupported } from "@/components/streams/detail-parts";
import { formatMs, NONE } from "@/lib/format";
import { LIST_INTERVAL_MS, SELECTED_INTERVAL_MS, type StreamRow } from "@/lib/monitor";
import {
  describeWindow,
  markerIndex,
  PIECE_STATE_HINTS,
  PIECE_STATE_LABELS,
  PIECE_STATES,
  type PieceState,
  type PieceWindow,
  parsePieceWindow,
  readyAhead,
} from "@/lib/pieces";
import { backoffMs, fetchStreamRoute } from "@/lib/stream-route";
import { cn } from "@/lib/utils";

export const piecesKey = (engineId: string, network: string, id: string) =>
  ["engine", engineId, "pieces", network, id] as const;

export type PiecesAnswer =
  /** `window` is null while the stream starts, or for a source without a piece window. */
  { state: "window"; window: PieceWindow | null } | { state: "unsupported" } | { state: "ended" };

export async function fetchPieces(
  engineId: string,
  network: string,
  id: string,
  signal?: AbortSignal,
): Promise<PiecesAnswer> {
  const answer = await fetchStreamRoute(engineId, network, id, "pieces", { signal });
  return answer.state === "ok"
    ? { state: "window", window: parsePieceWindow(answer.body) }
    : answer;
}

/**
 * Cell styles per state. Missing is a hollow box, so it reads without color; the others are
 * palette fills with at least 3:1 contrast against the card in both themes.
 */
const CELL: Record<PieceState, string> = {
  played: "bg-muted-foreground",
  have: "bg-success",
  requested: "bg-primary",
  missing: "border border-muted-foreground",
  evicted: "bg-destructive",
};

function Swatch({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("inline-block size-2.5 shrink-0 rounded-[2px]", className)} />
  );
}

function Strip({ window }: { window: PieceWindow }) {
  const pos = markerIndex(window, window.pos);
  const head = markerIndex(window, window.head);
  return (
    <div
      role="img"
      aria-label={describeWindow(window)}
      data-testid="piece-strip"
      className="flex min-w-0 flex-wrap gap-0.5 rounded-lg border p-2 sm:gap-[3px]"
    >
      {window.states.map((state, index) => {
        const piece = window.from + index;
        const peers = window.inFlight.get(piece);
        const marks = [index === pos && "playback position", index === head && "live head"]
          .filter(Boolean)
          .join(", ");
        return (
          <span
            // Cells are positions in a fixed-size window; the piece number is their identity.
            key={piece}
            data-state={state}
            data-pos={index === pos ? "" : undefined}
            title={`Piece ${piece}: ${PIECE_STATE_LABELS[state]}${
              peers !== undefined ? `, ${peers} peer${peers === 1 ? "" : "s"}` : ""
            }${marks ? ` (${marks})` : ""}`}
            className={cn(
              "size-2 shrink-0 rounded-[2px] sm:size-2.5",
              CELL[state],
              index === pos && "outline-2 outline-offset-1 outline-foreground",
              index === head &&
                index !== pos &&
                "outline-1 outline-offset-1 outline-dashed outline-foreground",
            )}
          />
        );
      })}
    </div>
  );
}

function Legend({ window }: { window: PieceWindow }) {
  return (
    <ul
      aria-label="Piece states"
      className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      {PIECE_STATES.map((state) => (
        <li key={state} className="flex items-center gap-1.5" title={PIECE_STATE_HINTS[state]}>
          <Swatch className={CELL[state]} />
          <span>{PIECE_STATE_LABELS[state]}</span>
          <span className="text-foreground tabular-nums" data-count={state}>
            {window.counts[state]}
          </span>
        </li>
      ))}
      <li className="flex items-center gap-1.5">
        <Swatch className="outline-2 outline-offset-1 outline-foreground" />
        <span>playback position</span>
      </li>
      <li className="flex items-center gap-1.5">
        <Swatch className="outline-1 outline-offset-1 outline-dashed outline-foreground" />
        <span>live head</span>
      </li>
    </ul>
  );
}

const piece = (value: number | null) => (value === null ? NONE : String(value));

function range(first: number | null, last: number | null): string {
  return first === null || last === null ? NONE : `${first}–${last}`;
}

function Bounds({ window }: { window: PieceWindow }) {
  const requested = [...window.inFlight.values()];
  const multi = requested.filter((peers) => peers > 1).length;
  const unassigned = requested.filter((peers) => peers === 0).length;
  const fields: [string, ReactNode, string?][] = [
    ["Window", range(window.from, window.to), "Pieces described by the strip"],
    ["Playback position", piece(window.pos), "The next piece Outpace outputs"],
    ["Ready after it", `${readyAhead(window)} pc`, "Contiguous held pieces from the position"],
    ["Delivered", piece(window.delivered), "The last piece handed to viewers"],
    ["Live head", piece(window.head), "The corroborated live head"],
    ["Request head", piece(window.last), "The highest piece Outpace may request"],
    ["Peers advertise", range(window.liveFirst, window.liveLast), "Range the unchoked peers hold"],
    [
      "In flight",
      requested.length === 0
        ? "0"
        : `${requested.length}${multi ? `, ${multi} from 2+ peers` : ""}${
            unassigned ? `, ${unassigned} unassigned` : ""
          }`,
      "Requested pieces, and how many peers hold a request for them",
    ],
    ["Snapshot age", formatMs(window.ageMs), "How old the engine's snapshot is"],
  ];
  return (
    <dl className="grid min-w-0 grid-cols-1 gap-x-6 gap-y-1 text-xs min-[420px]:grid-cols-2 lg:grid-cols-3">
      {fields.map(([label, value, hint]) => (
        <div key={label} className="flex min-w-0 justify-between gap-2" title={hint}>
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="min-w-0 truncate text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The Pieces tab: mounted only while selected (Radix unmounts inactive tabs), so it polls only
 * then, every 2 s, and not while the browser tab is hidden. Failed polls back off.
 */
export function PiecesTab({ row }: { row: StreamRow }) {
  const { engineId, network, id } = row.entry;
  const ended = row.status === null;
  const failures = useRef(0);
  const query = useQuery({
    queryKey: piecesKey(engineId, network, id),
    queryFn: async ({ signal }) => {
      try {
        const answer = await fetchPieces(engineId, network, id, signal);
        failures.current = 0;
        return answer;
      } catch (error) {
        failures.current += 1;
        throw error;
      }
    },
    enabled: !ended && !row.stale,
    refetchInterval: (q) => {
      const state = q.state.data?.state;
      if (state === "unsupported") return false;
      if (q.state.status === "error") return backoffMs(SELECTED_INTERVAL_MS, failures.current);
      return state === "ended" ? LIST_INTERVAL_MS : SELECTED_INTERVAL_MS;
    },
    retry: false,
  });

  if (ended || query.data?.state === "ended") return <Message>This stream has ended.</Message>;
  if (query.data?.state === "unsupported")
    return <Unsupported what="piece window" route="pieces" />;
  if (query.error && !query.data) {
    return <Message>Pieces unavailable: {query.error.message}</Message>;
  }
  if (query.data?.state !== "window") return <Message>Loading pieces…</Message>;
  const window = query.data.window;
  if (window === null) {
    return (
      <Message>
        No piece window yet: the stream is still starting, or its source has no live piece window.
      </Message>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-3" data-piece-count={window.states.length}>
      {query.error ? (
        <p className="text-xs text-warning">Last refresh failed: {query.error.message}</p>
      ) : null}
      <Legend window={window} />
      <Strip window={window} />
      <Bounds window={window} />
      {window.truncated ? (
        <p className="text-xs text-muted-foreground">
          The span to the request head is longer than the window: pieces past {window.to} are not
          described.
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Oldest piece first, left to right. Up to 16 played pieces are kept before the playback
        position for context. Hover a piece for its number and in-flight peers.
      </p>
    </div>
  );
}
