import { useInfiniteQuery } from "@tanstack/react-query";
import { LoaderCircle, Search } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";

import { ListPane, ListRow } from "@/components/play/ListPane";
import { SourcePicker } from "@/components/play/SourcePicker";
import { type StreamAction, StreamActions } from "@/components/play/StreamActions";
import { Button } from "@/components/ui/button";
import type { Engine } from "@/lib/engines";
import type { StreamTarget } from "@/lib/play/start";
import {
  type SearchSources,
  type SourceStatus,
  savedSkippedSources,
  saveSkippedSources,
  searchStreams,
  selectedSources,
} from "@/lib/play/stream-search";

function formatBitrate(bits: number | null): string | null {
  if (bits === null || bits <= 0) return null;
  return bits >= 1_000_000
    ? `${(bits / 1_000_000).toFixed(1)} Mbit/s`
    : `${Math.round(bits / 1000)} kbit/s`;
}

interface Submitted {
  query: string;
  sources: string[];
  /** Counts searches, so submitting the same text again starts from its first page. */
  run: number;
}

/**
 * Stream-name search on one engine, over the chosen sources. Searches only on submit and on Load
 * more: a source may limit how often it is asked and cool down after a failure.
 */
export function SearchPanel({
  engine,
  available,
  onPick,
  startPending,
}: {
  engine: Engine;
  available: SearchSources;
  onPick: (target: StreamTarget, action: StreamAction) => void;
  startPending: boolean;
}) {
  const { sources, legacy } = available;
  const [text, setText] = useState("");
  const [skipped, setSkipped] = useState(() => savedSkippedSources(engine.id));
  const [submitted, setSubmitted] = useState<Submitted | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const selected = selectedSources(sources, skipped);

  const choose = (next: string[]) => {
    const skip = sources.filter((s) => s.enabled && !next.includes(s.id)).map((s) => s.id);
    setSkipped(skip);
    saveSkippedSources(engine.id, skip);
  };

  const search = useInfiniteQuery({
    queryKey: ["play", "search", engine.id, submitted],
    queryFn: ({ pageParam, signal }) =>
      searchStreams(
        engine.id,
        {
          query: submitted?.query ?? "",
          sources: submitted?.sources ?? [],
          cursor: pageParam,
          legacy,
        },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
    enabled: submitted !== null,
    // Only the viewer asks again: a refetch would repeat every loaded page.
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  // A source's latest answer; one that is finished is missing from later pages.
  const statuses = new Map<string, SourceStatus>();
  for (const page of search.data?.pages ?? []) {
    for (const source of page.sources) statuses.set(source.id, source);
  }
  const waits = [...statuses.values()].map((status) => status.retryAt ?? 0);
  const waiting = Math.max(0, ...waits) > now;
  // A page can arrive between two ticks; start from its time, not from the last tick.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new page restarts the clock
  useEffect(() => setNow(Date.now()), [search.dataUpdatedAt]);
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [waiting]);

  const cooling = (id: string) => (statuses.get(id)?.retryAt ?? 0) > now;
  const busy = search.isFetching;
  const blocked = selected.every(cooling);
  const continuing = [...statuses.values()].filter((status) => status.more || status.error);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || blocked) return;
    setSubmitted({ query: text.trim(), sources: selected, run: (submitted?.run ?? 0) + 1 });
  };

  const results = search.data?.pages.flatMap((page) => page.results) ?? [];
  const failed = [...statuses.values()].filter((status) => status.error);
  const sourceName = (id: string) =>
    statuses.get(id)?.name ?? sources.find((source) => source.id === id)?.name ?? id;

  return (
    <>
      <section
        aria-label="Search"
        className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
      >
        <p className="text-xs text-muted-foreground">
          Finds streams by name through {engine.name}. Results are discovery data, not proof a
          stream plays.
        </p>
        <search>
          <form onSubmit={submit} className="flex min-w-0 flex-col gap-3">
            <div className="flex min-w-0 gap-2">
              <input
                type="search"
                aria-label="Search stream names"
                placeholder="Stream name"
                maxLength={256}
                value={text}
                onChange={(event) => setText(event.target.value)}
                className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
              />
              <Button type="submit" disabled={busy || blocked}>
                {busy ? (
                  <LoaderCircle aria-hidden className="animate-spin" />
                ) : (
                  <Search aria-hidden />
                )}
                Search
              </Button>
            </div>
            <SourcePicker sources={sources} selected={selected} onChange={choose} />
          </form>
        </search>
        {search.error ? (
          <p role="alert" className="text-sm text-destructive">
            {search.error.message}
          </p>
        ) : null}
        {failed.length ? (
          <ul role="alert" className="flex flex-col gap-1 text-sm text-destructive">
            {failed.map((status) => (
              <li key={status.id}>
                {status.name}: {status.error}
                {(status.retryAt ?? 0) > now
                  ? ` Try again in ${Math.ceil(((status.retryAt ?? 0) - now) / 1000)} s.`
                  : ""}
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <ListPane title="Results" label="Search results" testId="search-results">
        {results.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">
            {busy
              ? "Searching"
              : !search.data
                ? "Search for a stream name to list matches here."
                : failed.length === statuses.size
                  ? "No source answered."
                  : "No streams found."}
          </p>
        ) : (
          <>
            <ul aria-label="Matching streams" className="flex min-w-0 flex-col">
              {results.map((item, index) => {
                const name = item.name || "Unnamed stream";
                const facts = [item.categories.join(", "), formatBitrate(item.bitrate)].filter(
                  Boolean,
                );
                const id = `${item.network}/${item.selector}`;
                return (
                  <ListRow
                    // Results can repeat streams and are only ever appended.
                    // biome-ignore lint/suspicious/noArrayIndexKey: see above
                    key={index}
                    testId="search-result"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={name}>
                        {name}
                        {item.disabled ? (
                          <span className="ml-2 rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground">
                            disabled
                          </span>
                        ) : null}
                      </p>
                      <p className="truncate font-mono text-xs text-muted-foreground" title={id}>
                        {id}
                      </p>
                    </div>
                    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground sm:w-64">
                      <span
                        data-testid="result-source"
                        title={`Found in ${sourceName(item.source)}`}
                        className="max-w-32 shrink-0 truncate rounded-full border px-2 py-0.5"
                      >
                        {sourceName(item.source)}
                      </span>
                      <span className="truncate">{facts.join(" · ")}</span>
                    </div>
                    <StreamActions
                      compact
                      label={name}
                      engine={engine}
                      network={item.network}
                      selector={item.selector}
                      disabled={item.disabled}
                      startDisabled={startPending}
                      className="shrink-0"
                      onAction={(action) =>
                        onPick(
                          { engine, network: item.network, selector: item.selector, title: name },
                          action,
                        )
                      }
                    />
                  </ListRow>
                );
              })}
            </ul>
            {search.hasNextPage ? (
              <div className="p-2">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={busy || continuing.every((status) => cooling(status.id))}
                  onClick={() => void search.fetchNextPage()}
                >
                  {busy ? <LoaderCircle aria-hidden className="animate-spin" /> : null}
                  Load more
                </Button>
              </div>
            ) : null}
          </>
        )}
      </ListPane>
    </>
  );
}
