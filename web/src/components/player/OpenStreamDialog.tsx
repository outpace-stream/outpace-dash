import { ExternalLink, PictureInPicture2, Replace } from "lucide-react";
import { type ReactNode, useRef } from "react";

import { type PendingPlay, usePlayer, useWatchHref } from "@/components/player/PlayerProvider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { streamFullName, streamLabel } from "@/lib/play/label";
import { isInline } from "@/lib/player-controller";

const choiceClass = "h-auto w-full min-w-0 justify-start gap-3 px-3 py-2.5 text-left";

function ChoiceText({ title, children }: { title: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate">{title}</span>
      <span className="truncate text-xs font-normal text-muted-foreground">{children}</span>
    </span>
  );
}

/** Asks where a stream opens while others are already playing. */
export function OpenStreamDialog() {
  const { state, pending, settle } = usePlayer();
  const watchHref = useWatchHref();
  // The dialog keeps its text while it fades out.
  const lastRef = useRef<PendingPlay | null>(null);
  if (pending) lastRef.current = pending;
  const request = (pending ?? lastRef.current)?.request;
  if (!request) return null;
  const { players } = state;
  return (
    <Dialog open={pending !== null} onOpenChange={(open) => (open ? undefined : settle(null))}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="min-w-0 pr-6 break-words">
            Where should {streamLabel(request)} open?
          </DialogTitle>
          <DialogDescription>
            {players.length === 1
              ? "Another stream is already open."
              : `${players.length} streams are already open.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-col gap-2">
          <Button
            type="button"
            variant="outline"
            className={choiceClass}
            onClick={() => settle("popup")}
          >
            <PictureInPicture2 aria-hidden />
            <ChoiceText title="Open another pop-up">Play it next to what is open</ChoiceText>
          </Button>
          <Button asChild variant="outline" className={choiceClass}>
            {/* A link, so no pop-up blocker stops it. */}
            <a
              href={watchHref(request)}
              target="_blank"
              rel="noopener"
              onClick={() => settle("tab")}
            >
              <ExternalLink aria-hidden />
              <ChoiceText title="Open in a new tab">Play it in its own browser tab</ChoiceText>
            </a>
          </Button>
          <ul
            aria-label="Replace an open stream"
            className="-m-1 flex max-h-56 min-w-0 flex-col gap-2 overflow-y-auto p-1"
          >
            {players.map((player) => (
              <li key={player.id} className="min-w-0">
                <Button
                  type="button"
                  variant="outline"
                  className={choiceClass}
                  title={streamFullName(player)}
                  onClick={() => settle({ replace: player.id })}
                >
                  <Replace aria-hidden />
                  <ChoiceText title={`Replace ${streamLabel(player)}`}>
                    {isInline(state, player.id) ? "On this page" : "In a pop-up"} ·{" "}
                    {player.engine.name}
                  </ChoiceText>
                </Button>
              </li>
            ))}
          </ul>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => settle(null)}>
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
