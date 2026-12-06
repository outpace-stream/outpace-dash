import { useQuery } from "@tanstack/react-query";
import { LoaderCircle, Play, Power, Search } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";

import { CopyButton } from "@/components/player/CopyButton";
import { Button } from "@/components/ui/button";
import type { Engine } from "@/lib/engines";
import { publicUrl, SearchError, searchStreams, streamPath } from "@/lib/play/api";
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
}: {
  engine: Engine;
  onPick: (selector: string, action: "play" | "start") => void;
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
    <section
      aria-label="Search"
      className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <div>
        <h2 className="text-base font-semibold">Search</h2>
        <p className="text-xs text-muted-foreground">
          Stream names from the AceStream search service, through {engine.name}. Results are
          discovery data, not proof a stream plays.
        </p>
      </div>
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
            {busy ? <LoaderCircle aria-hidden className="animate-spin" /> : <Search aria-hidden />}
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

      {results.data ? (
        results.data.groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">No streams found.</p>
        ) : (
          <ul aria-label="Search results" className="flex min-w-0 flex-col gap-2">
            {results.data.groups.map((group, groupIndex) => (
              // Results can repeat infohashes; index keys keep the list stable.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              <li key={groupIndex} className="flex min-w-0 flex-col gap-1">
                {group.items.map((item, itemIndex) => {
                  const selector = `ih:${item.infohash}`;
                  const url = publicUrl(engine.publicUrl, streamPath(DEFAULT_NETWORK, selector));
                  const facts = [item.categories.join(", "), formatBitrate(item.bitrate)].filter(
                    Boolean,
                  );
                  return (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: see above
                      key={itemIndex}
                      data-testid="search-result"
                      className="flex min-w-0 flex-col gap-2 rounded-lg border bg-background/40 p-3 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium" title={item.name || group.name}>
                          {item.name || group.name || "Unnamed stream"}
                          {item.disabled ? (
                            <span className="ml-2 rounded-full border px-2 py-0.5 text-xs font-normal text-muted-foreground">
                              disabled
                            </span>
                          ) : null}
                        </p>
                        {facts.length ? (
                          <p className="truncate text-xs text-muted-foreground">
                            {facts.join(" · ")}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={item.disabled}
                          onClick={() => onPick(selector, "play")}
                        >
                          <Play aria-hidden />
                          Play
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={item.disabled}
                          onClick={() => onPick(selector, "start")}
                        >
                          <Power aria-hidden />
                          Start
                        </Button>
                        <CopyButton
                          text={url}
                          disabledReason={`${engine.name} has no public URL in the dashboard config.`}
                        />
                      </div>
                    </div>
                  );
                })}
              </li>
            ))}
          </ul>
        )
      ) : null}
    </section>
  );
}
