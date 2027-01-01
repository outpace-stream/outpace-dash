import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, type ReactNode, useId, useRef, useState } from "react";
import { Message, Unsupported } from "@/components/streams/detail-parts";
import { formatMs, NONE } from "@/lib/format";
import { LIST_INTERVAL_MS, SELECTED_INTERVAL_MS, type StreamRow } from "@/lib/monitor";
import {
  describeWindow,
  inFlightSummary,
  markerIndex,
  PIECE_STATE_HINTS,
  PIECE_STATE_LABELS,
  PIECE_STATES,
  type PieceState,
  type PieceWindow,
  parsePieceWindow,
  readyAhead,
} from "@/lib/pieces";
import { TVBUS_NETWORK } from "@/lib/play/selector";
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
 * Cell looks per state. Hue is never the only cue: played is a smaller square, held a solid
 * square, requested a ring, missing a thin hollow box, and evicted a solid square crossed by an
 * X. Fills use palette tokens with at least 3:1 contrast against the card in both themes.
 */
const CELL: Record<PieceState, string> = {
  played: "bg-muted-foreground scale-[0.6]",
  have: "bg-success",
  requested: "border-2 border-primary",
  missing: "border border-muted-foreground",
  evicted: "bg-destructive",
};

/** The X drawn over evicted cells, in the card color so it reads on the red fill. */
const CROSS: CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg, transparent 38%, var(--card) 38% 62%, transparent 62%), linear-gradient(-45deg, transparent 38%, var(--card) 38% 62%, transparent 62%)",
};

const cellStyle = (state: PieceState) => (state === "evicted" ? CROSS : undefined);

function Swatch({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <span
      aria-hidden
      style={style}
      className={cn("inline-block size-2.5 shrink-0 rounded-[2px]", className)}
    />
  );
}

/** One piece in words, for the cell's label and the readout. */
function pieceText(window: PieceWindow, index: number): string {
  const piece = window.from + index;
  const state = window.states[index] ?? "missing";
  const peers = window.inFlight.get(piece);
  const marks = [
    index === markerIndex(window, window.pos) && "playback position",
    index === markerIndex(window, window.head) && "live head",
  ]
    .filter(Boolean)
    .join(", ");
  return `Piece ${piece}: ${PIECE_STATE_LABELS[state]}${
    peers !== undefined ? `, requested from ${peers} peer${peers === 1 ? "" : "s"}` : ""
  }${marks ? ` (${marks})` : ""}`;
}

const STEP: Record<string, number> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
  PageUp: -32,
  PageDown: 32,
};

/**
 * The strip: one button per piece with a roving tab stop, so the whole strip is one Tab stop and
 * the arrow keys (Page Up/Down by 32, Home, End) move between pieces. Focusing or tapping a piece
 * selects it, and the readout below shows its details for touch and keyboard users alike.
 */
function Strip({ window }: { window: PieceWindow }) {
  const pos = markerIndex(window, window.pos);
  const head = markerIndex(window, window.head);
  const summaryId = useId();
  const [selected, setSelected] = useState<number | null>(null);
  const strip = useRef<HTMLFieldSetElement>(null);
  const index = selected === null ? null : markerIndex(window, selected);
  const current = index ?? pos ?? 0;
  const select = (next: number) => {
    const clamped = Math.max(0, Math.min(window.states.length - 1, next));
    setSelected(window.from + clamped);
    strip.current?.querySelector<HTMLButtonElement>(`[data-index="${clamped}"]`)?.focus();
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p id={summaryId} className="sr-only">
        {describeWindow(window)}
      </p>
      <fieldset
        ref={strip}
        aria-describedby={summaryId}
        data-testid="piece-strip"
        className="flex min-w-0 flex-wrap gap-0.5 rounded-lg border p-2 sm:gap-[3px]"
        onKeyDown={(event) => {
          const step = STEP[event.key];
          if (step !== undefined) select(current + step);
          else if (event.key === "Home") select(0);
          else if (event.key === "End") select(window.states.length - 1);
          else return;
          event.preventDefault();
        }}
      >
        <legend className="sr-only">Piece window</legend>
        {window.states.map((state, i) => {
          const piece = window.from + i;
          return (
            <button
              // Cells are positions in a fixed-size window; the piece number is their identity.
              key={piece}
              type="button"
              data-index={i}
              data-state={state}
              data-pos={i === pos ? "" : undefined}
              tabIndex={i === current ? 0 : -1}
              aria-label={pieceText(window, i)}
              aria-pressed={i === index}
              onClick={() => setSelected(piece)}
              onFocus={() => setSelected(piece)}
              style={cellStyle(state)}
              className={cn(
                "size-2 shrink-0 rounded-[2px] outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-2.5",
                CELL[state],
                i === pos && "outline-2 outline-offset-1 outline-foreground",
                i === head &&
                  i !== pos &&
                  "outline-1 outline-offset-1 outline-dashed outline-foreground",
                // Offset from the cell so it never reads as a requested cell's own border.
                i === index && i !== pos && "ring-2 ring-ring ring-offset-1 ring-offset-card",
              )}
            />
          );
        })}
      </fieldset>
      <p data-testid="piece-readout" className="min-w-0 text-xs tabular-nums">
        {index === null ? (
          <span className="text-muted-foreground">
            Tap a piece, or focus the strip and use the arrow keys, for its details.
          </span>
        ) : (
          pieceText(window, index)
        )}
      </p>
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
          <Swatch className={CELL[state]} style={cellStyle(state)} />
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
  const { inFlight, multi, unassigned } = inFlightSummary(window);
  const fields: [string, ReactNode, string?][] = [
    ["Window", range(window.from, window.to), "Pieces described by the strip"],
    ["Playback position", piece(window.pos), "The next piece Outpace outputs"],
    ["Ready after it", `${readyAhead(window)} pc`, "Contiguous held pieces from the position"],
    ["Delivered", piece(window.delivered), "The next piece not fully handed to viewers"],
    ["Live head", piece(window.head), "The corroborated live head"],
    ["Request head", piece(window.last), "The highest piece Outpace may request"],
    ["Peers advertise", range(window.liveFirst, window.liveLast), "Range the unchoked peers hold"],
    [
      "In flight",
      inFlight === 0
        ? "0"
        : `${inFlight}${multi ? `, ${multi} from 2+ peers` : ""}${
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
  if (window === null && network === TVBUS_NETWORK) {
    return (
      <Message>
        No piece window yet. Engines before v1.9.0 do not report one for TVBus streams.
      </Message>
    );
  }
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
        position for context.
      </p>
    </div>
  );
}
