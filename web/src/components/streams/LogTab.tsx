import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  CircleAlert,
  CircleCheck,
  CirclePlay,
  CircleStop,
  type LucideIcon,
  RefreshCw,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Message, Unsupported } from "@/components/streams/detail-parts";
import { LIST_INTERVAL_MS, SELECTED_INTERVAL_MS, type StreamRow } from "@/lib/monitor";
import {
  filterLog,
  LOG_CATEGORIES,
  LOG_CATEGORY_LABELS,
  LOG_LIMIT,
  type LogCategory,
  type LogEntry,
  type LogState,
  logSearch,
  logTypeLabel,
  mergeLog,
  parseLogPage,
  relativeTime,
  summarizeLogEntry,
} from "@/lib/stream-log";
import { backoffMs, fetchStreamRoute } from "@/lib/stream-route";
import { cn } from "@/lib/utils";

export const logKey = (engineId: string, network: string, id: string) =>
  ["engine", engineId, "log", network, id] as const;

export type LogAnswer =
  | { state: "log"; log: LogState }
  | { state: "unsupported" }
  /** The stream stopped and its log expired; entries read before are kept. */
  | { state: "ended"; log: LogState | null };

/**
 * Reads the entries after the ones already in the cache (`?since=`), and folds them in. Seqs
 * start from the engine's start time in microseconds, so a restarted engine's entries simply
 * follow the old ones; only an engine whose clock went back answers with its whole log, which
 * `mergeLog` reads as a reset.
 */
export async function fetchLog(
  client: QueryClient,
  engineId: string,
  network: string,
  id: string,
  signal?: AbortSignal,
): Promise<LogAnswer> {
  const cached = client.getQueryData<LogAnswer>(logKey(engineId, network, id));
  const prev = cached && cached.state !== "unsupported" ? cached.log : null;
  const search = logSearch(prev);
  const answer = await fetchStreamRoute(engineId, network, id, "log", { signal, search });
  if (answer.state === "unsupported") return answer;
  if (answer.state === "ended") return { state: "ended", log: prev };
  const since = search ? (prev?.lastSeq ?? 0) : 0;
  return { state: "log", log: mergeLog(prev, parseLogPage(answer.body), since) };
}

type Tone = "ok" | "warn" | "bad" | "accent" | "muted";

const TONES: Record<Tone, string> = {
  ok: "bg-success/15 text-success",
  warn: "bg-warning/15 text-warning",
  bad: "bg-destructive/15 text-destructive",
  accent: "bg-primary/15 text-primary",
  muted: "bg-muted text-muted-foreground",
};

function look(entry: LogEntry): { icon: LucideIcon; tone: Tone } {
  switch (entry.type) {
    case "stream_started":
      return { icon: CirclePlay, tone: "ok" };
    case "stream_stopped":
      return { icon: CircleStop, tone: entry.reason === "failed" ? "bad" : "muted" };
    case "stream_phase":
      return { icon: Activity, tone: entry.phase === "failed" ? "bad" : "accent" };
    case "stream_stalled":
      return { icon: CircleAlert, tone: "warn" };
    case "stream_recovered":
      return { icon: CircleCheck, tone: "ok" };
    case "upstream_reconnect":
      return { icon: RefreshCw, tone: "warn" };
    case "peer_joined":
      return { icon: UserPlus, tone: "muted" };
    case "peer_dropped":
      return { icon: UserMinus, tone: "muted" };
    case "peers_changed":
      return { icon: Users, tone: "muted" };
    default:
      return { icon: Activity, tone: "muted" };
  }
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function EntryRow({ entry, now }: { entry: LogEntry; now: number }) {
  const { icon: Icon, tone } = look(entry);
  const summary = summarizeLogEntry(entry);
  const at = entry.atMs === null ? null : new Date(entry.atMs);
  return (
    <li
      data-seq={entry.seq}
      data-type={entry.type}
      // Phone: type and time on one line, the summary below at full width. Wider: one line.
      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1 px-3 py-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center"
    >
      <span
        className={cn(
          "inline-flex w-fit shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
          TONES[tone],
        )}
      >
        <Icon aria-hidden className="size-3" />
        {logTypeLabel(entry.type)}
      </span>
      <span
        className={cn(
          "order-last col-span-2 min-w-0 break-words sm:order-none sm:col-span-1",
          (entry.type === "peer_joined" || entry.type === "peer_dropped") &&
            (entry.address ? "font-mono text-xs leading-5 break-all" : "text-muted-foreground"),
        )}
        title={summary}
      >
        {summary}
      </span>
      {at ? (
        <time
          dateTime={at.toISOString()}
          title={at.toLocaleString()}
          className="flex shrink-0 items-baseline gap-2 text-xs leading-4 tabular-nums"
        >
          <span>{relativeTime(entry.atMs as number, now)}</span>
          <span className="text-muted-foreground">{clock.format(at)}</span>
        </time>
      ) : null}
    </li>
  );
}

function Filters({
  entries,
  hidden,
  onToggle,
  onReset,
}: {
  entries: readonly LogEntry[];
  hidden: ReadonlySet<LogCategory>;
  onToggle: (category: LogCategory) => void;
  onReset: () => void;
}) {
  const counts = new Map<LogCategory, number>();
  for (const entry of entries) counts.set(entry.category, (counts.get(entry.category) ?? 0) + 1);
  const shown = LOG_CATEGORIES.filter((category) => counts.has(category) || hidden.has(category));
  const chip =
    "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";
  return (
    <fieldset className="flex min-w-0 flex-wrap gap-1.5">
      <legend className="sr-only">Show event types</legend>
      <button
        type="button"
        aria-pressed={hidden.size === 0}
        onClick={onReset}
        className={cn(
          chip,
          hidden.size === 0 ? "bg-accent text-foreground" : "text-muted-foreground",
        )}
      >
        All
        <span className="tabular-nums">{entries.length}</span>
      </button>
      {shown.map((category) => {
        const on = !hidden.has(category);
        return (
          <button
            key={category}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(category)}
            className={cn(
              chip,
              on ? "bg-accent text-foreground" : "text-muted-foreground line-through",
            )}
          >
            {LOG_CATEGORY_LABELS[category]}
            <span className="tabular-nums no-underline">{counts.get(category) ?? 0}</span>
          </button>
        );
      })}
    </fieldset>
  );
}

/** Relative times advance this often while the tab is open, even when polling has stopped. */
const TICK_MS = 10_000;

/** The current time, refreshed every `ms` while the page is visible and on becoming visible. */
function useClock(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") setNow(Date.now());
    };
    const timer = setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ms]);
  return now;
}

/**
 * The Log tab: mounted only while selected, so it polls only then, every 2 s with `?since=`,
 * and not while the browser tab is hidden. Failed polls back off. The list lives in the query
 * cache, so switching tabs and back continues where it left off.
 */
export function LogTab({ row }: { row: StreamRow }) {
  const { engineId, network, id } = row.entry;
  const client = useQueryClient();
  const [hidden, setHidden] = useState<ReadonlySet<LogCategory>>(new Set());
  const ended = row.status === null;
  const failures = useRef(0);
  const ticked = useClock(TICK_MS);
  const query = useQuery({
    queryKey: logKey(engineId, network, id),
    queryFn: async ({ signal }) => {
      try {
        const answer = await fetchLog(client, engineId, network, id, signal);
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

  const data = query.data;
  if (data?.state === "unsupported") return <Unsupported what="stream log" route="log" />;
  const log = data ? data.log : null;
  const gone = ended || data?.state === "ended";
  if (!log) {
    if (gone) return <Message>This stream has ended.</Message>;
    if (query.error) return <Message>Log unavailable: {query.error.message}</Message>;
    return <Message>Loading log…</Message>;
  }

  const entries = filterLog(log.entries, hidden);
  const gaps = new Set(log.gaps);
  const now = Math.max(ticked, query.dataUpdatedAt);
  const toggle = (category: LogCategory) => {
    const next = new Set(hidden);
    if (next.has(category)) next.delete(category);
    else next.add(category);
    setHidden(next);
  };
  return (
    <div className="flex min-w-0 flex-col gap-2" data-log-count={log.entries.length}>
      {query.error ? (
        <p className="text-xs text-warning">Last refresh failed: {query.error.message}</p>
      ) : null}
      {gone ? (
        <p className="text-xs text-muted-foreground">
          This stream has ended; these are the events read before it did.
        </p>
      ) : !log.running && log.entries.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          The session stopped; the engine keeps its log for 60 seconds.
        </p>
      ) : null}
      {log.entries.length === 0 ? (
        <Message>No events yet.</Message>
      ) : (
        <>
          <Filters
            entries={log.entries}
            hidden={hidden}
            onToggle={toggle}
            onReset={() => setHidden(new Set())}
          />
          {entries.length === 0 ? (
            <Message>No events of the selected types.</Message>
          ) : (
            <ol
              aria-label="Stream log"
              className="flex min-w-0 flex-col divide-y rounded-lg border"
            >
              {entries.flatMap((entry) => {
                const row = <EntryRow key={entry.seq} entry={entry} now={now} />;
                if (!gaps.has(entry.seq)) return [row];
                return [
                  row,
                  <li
                    key={`gap-${entry.seq}`}
                    data-gap
                    className="px-3 py-1.5 text-center text-xs text-muted-foreground"
                  >
                    Some earlier events (mostly peer events) were dropped by the engine's log cap
                  </li>,
                ];
              })}
            </ol>
          )}
        </>
      )}
      <p className="text-xs text-muted-foreground">
        Newest first. {log.trimmed ? `Only the newest ${LOG_LIMIT} events are kept here. ` : ""}
        {log.capacity !== null
          ? `The engine keeps up to ${log.capacity} events per stream, with peer events capped separately so they never push out stream events.`
          : ""}
      </p>
    </div>
  );
}
