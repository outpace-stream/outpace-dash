import { LoaderCircle } from "lucide-react";

import { ListPane, ListRow } from "@/components/play/ListPane";
import { type StreamAction, StreamActions } from "@/components/play/StreamActions";
import { type Engine, useEngines } from "@/lib/engines";
import { type HistoryEntry, HistoryError, useHistory } from "@/lib/play-history";
import { relativeTime } from "@/lib/stream-log";

/**
 * Every stream the configured engines played, newest first, from the dashboard server's history
 * (recorded from the engines' event feeds, so plays from VLC and other players are listed too).
 */
export function HistoryPane({
  onAction,
  startPending,
  active,
}: {
  onAction: (engine: Engine, entry: HistoryEntry, action: StreamAction) => void;
  startPending: boolean;
  /** The pane is on screen; it is not refreshed while its tab is hidden. */
  active: boolean;
}) {
  const history = useHistory(active);
  const engines = useEngines().data?.engines ?? [];
  const now = Date.now();
  const error = history.error instanceof HistoryError ? history.error : null;

  return (
    <ListPane
      title="History"
      label="Play history"
      testId="history"
      description="Every stream the dashboard's engines played, whoever watched it, newest first."
    >
      {history.isPending ? (
        <p className="flex items-center gap-2 p-2 text-sm text-muted-foreground">
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          Loading history
        </p>
      ) : history.isError ? (
        <p role="alert" className="p-2 text-sm text-muted-foreground">
          {error?.unavailable
            ? `History is off on the dashboard server: ${error.message}`
            : `History could not be loaded: ${error?.message ?? "request failed"}.`}
        </p>
      ) : history.data.length === 0 ? (
        <p className="p-2 text-sm text-muted-foreground">
          Nothing played yet. Streams appear here once an engine starts them.
        </p>
      ) : (
        <ul aria-label="Played streams" className="flex min-w-0 flex-col">
          {history.data.map((entry) => {
            const engine = engines.find((item) => item.id === entry.engine) ?? null;
            const title = entry.name ?? entry.id;
            return (
              <ListRow key={`${entry.engine}/${entry.network}/${entry.id}`} testId="history-row">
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
                    {engine?.name ?? `${entry.engine} (removed)`}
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
                  className="shrink-0"
                  onAction={(action) => engine && onAction(engine, entry, action)}
                />
              </ListRow>
            );
          })}
        </ul>
      )}
    </ListPane>
  );
}
