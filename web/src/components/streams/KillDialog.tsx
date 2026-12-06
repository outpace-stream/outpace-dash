import { useEffect } from "react";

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
import { type StreamRow, useKillStream } from "@/lib/monitor";
import { streamName } from "@/lib/streams";

/** Confirms a Kill, runs it, and closes on success; a failure stays visible in the dialog. */
export function KillDialog({
  target,
  onClose,
  onKilled,
}: {
  target: StreamRow | null;
  onClose: () => void;
  /** Runs after a successful kill, before the dialog closes. */
  onKilled?: (row: StreamRow) => void;
}) {
  const kill = useKillStream();
  const { reset } = kill;

  // A new target starts without the previous attempt's error.
  useEffect(() => {
    if (target) reset();
  }, [target, reset]);

  const name = target ? streamName(target.entry, target.status) : "";
  const viewers = target?.status?.clients ?? target?.entry.clients ?? 0;
  // Before a session exists the engine's DELETE answers 404 and the start attempt carries on.
  const starting = target?.status?.phase === "resolving" || target?.status?.phase === "connecting";

  return (
    <AlertDialog open={target !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words">Kill {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This force-stops the stream on {target?.engine.name}
            {viewers > 0
              ? ` and disconnects ${viewers} ${viewers === 1 ? "viewer" : "viewers"}`
              : ""}
            . A viewer that requests it again starts a new session.
          </AlertDialogDescription>
          {starting ? (
            <p data-testid="kill-starting-note" className="text-sm text-warning">
              This stream is still {target?.status?.phase}. The engine can only stop a running
              session, so a start in progress may continue and the stream may appear again.
            </p>
          ) : null}
        </AlertDialogHeader>
        {kill.error ? (
          <p role="alert" className="break-words text-sm text-destructive">
            Could not stop the stream: {kill.error.message}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={kill.isPending}>Cancel</AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            disabled={kill.isPending}
            onClick={() => {
              if (!target) return;
              kill.mutate(target.entry, {
                onSuccess: () => {
                  onKilled?.(target);
                  onClose();
                },
              });
            }}
          >
            {kill.isPending ? "Stopping…" : "Kill stream"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
