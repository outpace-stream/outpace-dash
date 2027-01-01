import { LoaderCircle, Search, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";

import { rowClass, Section, SectionText } from "@/components/layout/Page";
import { type StreamAction, StreamActions } from "@/components/play/StreamActions";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type Engine, useEngines } from "@/lib/engines";
import {
  type HistoryEntry,
  HistoryError,
  type HistoryRemoval,
  searchHistory,
  useHistory,
  useHistoryCount,
  usePendingRemovals,
  useRemoveHistory,
  withoutPending,
} from "@/lib/play-history";
import { useEngineScope } from "@/lib/scope";
import { relativeTime } from "@/lib/stream-log";

/** Rows shown at first, and added by each Show more. */
const PAGE = 40;

const plural = (count: number) => `${count} ${count === 1 ? "entry" : "entries"}`;
const rowKey = (entry: HistoryEntry) => `${entry.engine}/${entry.network}/${entry.id}`;

/**
 * Every stream the configured engines played, newest first, from the dashboard server's history
 * (recorded from the engines' event feeds, so plays from VLC and other players are listed too).
 */
export function HistoryPane({
  onAction,
  startPending,
}: {
  onAction: (engine: Engine, entry: HistoryEntry, action: StreamAction) => void;
  startPending: boolean;
}) {
  const [query, setQuery] = useState("");
  const searching = query.trim() !== "";
  const history = useHistory(searching);
  const engines = useEngines().data?.engines ?? [];
  const { engine: selected } = useEngineScope();
  const remove = useRemoveHistory();
  // Rows whose removal is still waiting for the server stay hidden, whatever a refetch says.
  const pending = usePendingRemovals();
  const listed = history.data ? withoutPending(history.data, pending) : [];
  const engineName = (id: string) =>
    engines.find((item) => item.id === id)?.name ?? `${id} (removed)`;
  const visible = searchHistory(listed, query, engineName);
  const [limit, setLimit] = useState(PAGE);
  const shown = visible.slice(0, limit);
  const [confirming, setConfirming] = useState(false);
  // The last failed removal: what it tried and why it failed.
  const [failed, setFailed] = useState<{ what: string; message: string } | null>(null);
  // Read by screen readers: what the last removal did.
  const [announcement, setAnnouncement] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const clearRef = useRef<HTMLButtonElement>(null);
  // Set when the dialog closes because Clear was confirmed, so focus goes to the heading.
  const clearedRef = useRef(false);
  const now = Date.now();
  const error = history.error instanceof HistoryError ? history.error : null;

  const count = useHistoryCount(selected?.id ?? null, confirming);

  const run = (removal: HistoryRemoval, what: string, done: string) => {
    setFailed(null);
    setAnnouncement("");
    // `mutateAsync` settles once per call, even while another removal is in flight.
    remove.mutateAsync(removal).then(
      (outcome) =>
        setAnnouncement(outcome === "missing" ? `${what} was no longer in the history` : done),
      (reason: unknown) =>
        setFailed({
          what,
          message: reason instanceof Error ? reason.message : "request failed",
        }),
    );
  };

  /**
   * Moves focus off a row about to go: to the next row's remove button, else the previous
   * row's, else the list heading.
   */
  const focusAfter = (index: number) => {
    const neighbour = shown[index + 1] ?? shown[index - 1];
    const key = neighbour ? rowKey(neighbour) : null;
    const button = key
      ? Array.from(
          listRef.current?.querySelectorAll<HTMLButtonElement>("[data-history-remove]") ?? [],
        ).find((item) => item.dataset.historyRemove === key)
      : undefined;
    (button ?? headingRef.current)?.focus();
  };

  return (
    <Section
      title="History"
      label="Play history"
      testId="history"
      headingRef={headingRef}
      description="Everything the dashboard's engines played, newest first."
      actions={
        error?.unavailable ? null : (
          <>
            {listed.length > 0 || searching ? (
              <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  placeholder="Search history"
                  aria-label="Search history"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setLimit(PAGE);
                    setAnnouncement("");
                  }}
                  className="h-8 pl-8"
                />
              </div>
            ) : null}
            {selected ? (
              <Button
                ref={clearRef}
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setConfirming(true)}
                title={`Clear the play history of ${selected.name}`}
              >
                Clear history
              </Button>
            ) : null}
          </>
        )
      }
    >
      <p role="status" aria-live="polite" className="sr-only">
        {announcement ||
          (searching && history.data && !history.isPlaceholderData
            ? `${plural(visible.length)} found`
            : "")}
      </p>
      {failed ? (
        <p role="alert" className="break-words pt-3 text-sm text-destructive">
          Could not remove {failed.what}: {failed.message}
        </p>
      ) : null}
      <AlertDialog open={confirming && selected !== null} onOpenChange={setConfirming}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // The Clear button is not a dialog trigger, so Radix has nowhere to return focus.
            event.preventDefault();
            if (clearedRef.current) {
              // The rows it cleared are gone: start from the list.
              clearedRef.current = false;
              headingRef.current?.focus();
            } else {
              clearRef.current?.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Clear the history of {selected?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {count.data === 0
                ? `${selected?.name} has no entries in the dashboard's history, so there is nothing to clear.`
                : count.data !== undefined
                  ? `This removes ${plural(count.data)} that ${selected?.name} played from the dashboard's history.`
                  : count.isError
                    ? `This removes every entry that ${selected?.name} played from the dashboard's history.`
                    : "Counting the entries…"}
              {count.data === 0
                ? null
                : " Other engines keep theirs; streams still running are listed again when the dashboard next reconnects to the engine."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={count.isPending || count.data === 0}
              onClick={() => {
                if (!selected) return;
                const cleared = count.data;
                clearedRef.current = true;
                setConfirming(false);
                run(
                  { engine: selected.id },
                  `the history of ${selected.name}`,
                  cleared !== undefined
                    ? `Cleared ${plural(cleared)} of ${selected.name}`
                    : `Cleared the history of ${selected.name}`,
                );
              }}
            >
              {count.data ? `Clear ${plural(count.data)}` : "Clear history"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {history.isPending ? (
        <SectionText>
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          Loading history
        </SectionText>
      ) : history.isError ? (
        <p role="alert" className="py-4 text-sm text-muted-foreground">
          {error?.unavailable
            ? `History is off on the dashboard server: ${error.message}`
            : `History could not be loaded: ${error?.message ?? "request failed"}.`}
        </p>
      ) : visible.length === 0 ? (
        <SectionText>
          {!searching
            ? "Nothing played yet. Streams appear here once an engine starts them."
            : history.isPlaceholderData
              ? "Searching…"
              : "No stream in the history matches."}
        </SectionText>
      ) : (
        <ul ref={listRef} aria-label="Played streams" className="flex min-w-0 flex-col divide-y">
          {shown.map((entry, index) => {
            const engine = engines.find((item) => item.id === entry.engine) ?? null;
            const title = entry.name ?? entry.id;
            return (
              <li key={rowKey(entry)} data-testid="history-row" className={rowClass}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={title}>
                    {entry.name ?? "Unnamed stream"}
                  </p>
                  <p className="truncate font-mono text-xs text-muted-foreground" title={entry.id}>
                    {entry.network}/{entry.id}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground sm:w-56 sm:flex-col sm:items-start sm:gap-0">
                  <span className="truncate" title={engine ? undefined : "No longer configured"}>
                    {engineName(entry.engine)}
                  </span>
                  <span title={new Date(entry.lastPlayed).toLocaleString()}>
                    {relativeTime(entry.lastPlayed, now)}
                    {entry.plays > 1 ? ` · ${entry.plays} plays` : ""}
                  </span>
                </div>
                <StreamActions
                  compact
                  label={title}
                  engine={engine}
                  network={entry.network}
                  selector={entry.id}
                  startDisabled={startPending}
                  onAction={(action) => engine && onAction(engine, entry, action)}
                  extra={
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${title} from history`}
                      title="Remove from history"
                      data-history-remove={rowKey(entry)}
                      className="px-2 text-muted-foreground hover:text-destructive"
                      onClick={() => {
                        focusAfter(index);
                        run(
                          {
                            engine: entry.engine,
                            target: { network: entry.network, id: entry.id },
                          },
                          title,
                          `Removed ${title}`,
                        );
                      }}
                    >
                      <Trash2Icon aria-hidden />
                    </Button>
                  }
                />
              </li>
            );
          })}
        </ul>
      )}
      {visible.length > limit ? (
        <Button
          type="button"
          variant="outline"
          className="mt-4"
          onClick={() => setLimit(limit + PAGE)}
        >
          Show more
        </Button>
      ) : null}
    </Section>
  );
}
