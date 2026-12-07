import { useQuery } from "@tanstack/react-query";
import { LoaderCircle, Search } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";

import { ListPane, ListRow } from "@/components/play/ListPane";
import { type StreamAction, StreamActions } from "@/components/play/StreamActions";
import { Button } from "@/components/ui/button";
import type { Engine } from "@/lib/engines";
import { SearchError, searchStreams } from "@/lib/play/api";
import { DEFAULT_NETWORK } from "@/lib/play/selector";

function formatBitrate(bits: number | null): string | null {
  if (bits === null || bits <= 0) return null;
  return bits >= 1_000_000
    ? `${(bits / 1_000_000).toFixed(1)} Mbit/s`
    : `${Math.round(bits / 1000)} kbit/s`;
}

/**
 * Stream-name search on one engine (`GET /search`). Searches only on submit: the engine allows two
 * searches at a time, one start per second, and cools down for 30 s after a failure.
 */
export function SearchPanel({
  engine,
  onPick,
  startPending,
}: {
  engine: Engine;
  onPick: (selector: string, action: StreamAction, title: string) => void;
  startPending: boolean;
}) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const results = useQuery({
    queryKey: ["play", "search", engine.id, query],
    queryFn: ({ signal }) => searchStreams(engine.id, query ?? "", { signal }),
    enabled: query !== null,
    staleTime: 30_000,
    retry: false,
  });

  const error = results.error instanceof SearchError ? results.error : null;
  const retryAfter = error?.retryAfter ?? null;
  useEffect(() => {
    // Every refused search (even with the same Retry-After) starts a new cooldown.
    if (retryAfter && results.errorUpdatedAt) {
      setCooldownUntil(results.errorUpdatedAt + retryAfter * 1000);
      setNow(Date.now());
    }
  }, [retryAfter, results.errorUpdatedAt]);

  const cooling = cooldownUntil > now;
  useEffect(() => {
    if (!cooling) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [cooling]);

  const busy = results.isFetching;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNow(Date.now());
    if (busy || cooling) return;
    const next = text.trim();
    if (next === query) void results.refetch();
    else setQuery(next);
  };

  return (
    <>
      <section
        aria-label="Search"
        className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
      >
        <p className="text-xs text-muted-foreground">
          Stream names from the AceStream search service, through {engine.name}. Results are
          discovery data, not proof a stream plays.
        </p>
        <search>
          <form onSubmit={submit} className="flex min-w-0 gap-2">
            <input
              type="search"
              aria-label="Search stream names"
              placeholder="Stream name"
              maxLength={256}
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm"
            />
            <Button type="submit" disabled={busy || cooling}>
              {busy ? (
                <LoaderCircle aria-hidden className="animate-spin" />
              ) : (
                <Search aria-hidden />
              )}
              Search
            </Button>
          </form>
        </search>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error.message}
            {cooling ? ` Try again in ${Math.ceil((cooldownUntil - now) / 1000)} s.` : ""}
          </p>
        ) : results.error ? (
          <p role="alert" className="text-sm text-destructive">
            Search failed.
          </p>
        ) : null}
      </section>

      <ListPane title="Results" label="Search results" testId="search-results">
        {!results.data ? (
          <p className="p-2 text-sm text-muted-foreground">
            {busy ? "Searching" : "Search for a stream name to list matches here."}
          </p>
        ) : results.data.groups.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">No streams found.</p>
        ) : (
          <ul aria-label="Matching streams" className="flex min-w-0 flex-col">
            {results.data.groups.flatMap((group, groupIndex) =>
              group.items.map((item, itemIndex) => {
                const selector = `ih:${item.infohash}`;
                const name = item.name || group.name || "Unnamed stream";
                const facts = [item.categories.join(", "), formatBitrate(item.bitrate)].filter(
                  Boolean,
                );
                return (
                  <ListRow
                    // Results can repeat infohashes; index keys keep the list stable.
                    // biome-ignore lint/suspicious/noArrayIndexKey: see above
                    key={`${groupIndex}/${itemIndex}`}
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
                      <p
                        className="truncate font-mono text-xs text-muted-foreground"
                        title={selector}
                      >
                        {DEFAULT_NETWORK}/{selector}
                      </p>
                    </div>
                    <div className="truncate text-xs text-muted-foreground sm:w-56">
                      {facts.length ? facts.join(" · ") : null}
                    </div>
                    <StreamActions
                      compact
                      label={name}
                      engine={engine}
                      network={DEFAULT_NETWORK}
                      selector={selector}
                      disabled={item.disabled}
                      startDisabled={startPending}
                      className="shrink-0"
                      onAction={(action) => onPick(selector, action, name)}
                    />
                  </ListRow>
                );
              }),
            )}
          </ul>
        )}
      </ListPane>
    </>
  );
}
