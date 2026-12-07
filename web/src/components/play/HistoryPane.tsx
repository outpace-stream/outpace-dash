import { LoaderCircle, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { ListPane, ListRow } from "@/components/play/ListPane";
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
import { type Engine, useEngines } from "@/lib/engines";
import {
  type HistoryEntry,
  HistoryError,
  type HistoryRemoval,
  useHistory,
  useHistoryCount,
  useRemoveHistory,
} from "@/lib/play-history";
import { useEngineScope } from "@/lib/scope";
import { relativeTime } from "@/lib/stream-log";

const plural = (count: number) => `${count} ${count === 1 ? "entry" : "entries"}`;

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
  const history = useHistory();
  const engines = useEngines().data?.engines ?? [];
  const { engine: selected } = useEngineScope();
  const remove = useRemoveHistory();
  const [confirming, setConfirming] = useState(false);
  // What the last failed removal tried, for its message.
  const [failed, setFailed] = useState<string | null>(null);
  const now = Date.now();
  const error = history.error instanceof HistoryError ? history.error : null;
  const selectedCount = selected
    ? (history.data?.filter((entry) => entry.engine === selected.id).length ?? 0)
    : 0;

  const count = useHistoryCount(selected?.id ?? null, confirming);

  const run = (removal: HistoryRemoval, what: string) => {
    setFailed(null);
    remove.mutate(removal, { onError: () => setFailed(what) });
  };

  return (
    <ListPane
      title="History"
      label="Play history"
      testId="history"
      description="Every stream the dashboard's engines played, whoever watched it, newest first."
      actions={
        selected && selectedCount > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setConfirming(true)}
            title={`Clear the play history of ${selected.name}`}
          >
            Clear history
          </Button>
        ) : null
      }
    >
      {failed && remove.error ? (
        <p role="alert" className="break-words p-2 text-sm text-destructive">
          Could not remove {failed}: {remove.error.message}
        </p>
      ) : null}
      <AlertDialog open={confirming && selected !== null} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Clear the history of {selected?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {count.data !== undefined
                ? `This removes ${plural(count.data)} that ${selected?.name} played from the dashboard's history.`
                : count.isError
                  ? `This removes every entry that ${selected?.name} played from the dashboard's history.`
                  : "Counting the entries…"}{" "}
              Other engines keep theirs; streams still running are listed again when the dashboard
              next reconnects to the engine.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={count.isPending}
              onClick={() => {
                setConfirming(false);
                if (selected) run({ engine: selected.id }, `the history of ${selected.name}`);
              }}
            >
              {count.data !== undefined ? `Clear ${plural(count.data)}` : "Clear history"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
                <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-2">
                  <StreamActions
                    compact
                    label={title}
                    engine={engine}
                    network={entry.network}
                    selector={entry.id}
                    startDisabled={startPending}
                    onAction={(action) => engine && onAction(engine, entry, action)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${title} from history`}
                    title="Remove from history"
                    className="px-2 text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      run(
                        {
                          engine: entry.engine,
                          target: { network: entry.network, id: entry.id },
                        },
                        title,
                      )
                    }
                  >
                    <Trash2Icon aria-hidden />
                  </Button>
                </div>
              </ListRow>
            );
          })}
        </ul>
      )}
    </ListPane>
  );
}
