import { Link } from "@tanstack/react-router";
import { Cast, Play, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { formatMs, NONE } from "@/lib/format";
import type { StreamRow } from "@/lib/monitor";
import { type Lag, type StateBadge, stateBadge } from "@/lib/streams";
import { cn } from "@/lib/utils";

export function StatePill({ badge, className }: { badge: StateBadge; className?: string }) {
  return (
    <span
      data-tone={badge.tone}
      className={cn(
        "inline-flex max-w-full items-center truncate rounded-full px-2 py-0.5 text-[11px] font-medium",
        badge.tone === "ok" && "bg-success/15 text-success",
        badge.tone === "warn" && "bg-warning/15 text-warning",
        badge.tone === "bad" && "bg-destructive/15 text-destructive",
        badge.tone === "muted" && "bg-muted text-muted-foreground",
        className,
      )}
    >
      {badge.label}
    </span>
  );
}

export function rowBadge(row: StreamRow): StateBadge {
  if (row.status === undefined) {
    return row.statusError
      ? { label: "Status unavailable", tone: "warn" }
      : { label: "Loading", tone: "muted" };
  }
  if (row.status === null) return { label: "Ended", tone: "muted" };
  return stateBadge(row.status);
}

/** How far the output trails the live edge: `edge`, a duration, or a piece count. */
export function formatLag(lag: Lag | null | undefined): string {
  if (!lag || lag.headPieces === null) return NONE;
  if (lag.headPieces === 0) return "edge";
  if (lag.headMs !== null) return formatMs(lag.headMs);
  return `${lag.headPieces} pc`;
}

/** Server-side buffer as a bar (full at 10 s) and its duration. */
export function BufferBar({ ms }: { ms: number | null | undefined }) {
  if (ms === null || ms === undefined) return <span className="text-muted-foreground">{NONE}</span>;
  const width = Math.min(ms / 10_000, 1) * 100;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span aria-hidden className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-muted">
        <span
          className={cn("block h-full rounded-full", ms < 2_000 ? "bg-warning" : "bg-primary")}
          style={{ width: `${width}%` }}
        />
      </span>
      <span className="truncate tabular-nums">{formatMs(ms)}</span>
    </span>
  );
}

/** The stream a row's actions act on: its engine, native network and id. */
export interface StreamRef {
  engineId: string;
  network: string;
  id: string;
}

/**
 * Play, Cast and Kill. Play links to the Play page, which opens the player for this stream on
 * its engine; Cast opens the renderer picker and is left out when `onCast` is not given (the
 * engine reports casting off).
 */
export function StreamActions({
  name,
  stream,
  onKill,
  onCast,
  labels = false,
  className,
}: {
  name: string;
  stream: StreamRef;
  onKill: () => void;
  onCast?: () => void;
  /** Show text labels next to the icons. */
  labels?: boolean;
  className?: string;
}) {
  const size = labels ? "sm" : "icon";
  const iconClass = labels ? undefined : "size-7";
  return (
    <div className={cn("flex shrink-0 items-center gap-1", className)}>
      <Button asChild variant="ghost" size={size} className={iconClass}>
        <Link
          to="/play"
          search={{ engine: stream.engineId, network: stream.network, id: stream.id }}
          aria-label={labels ? undefined : `Play ${name}`}
          title="Play in the browser"
        >
          <Play />
          {labels ? "Play" : null}
        </Link>
      </Button>
      {onCast ? (
        <Button
          type="button"
          variant="ghost"
          size={size}
          className={iconClass}
          aria-label={labels ? undefined : `Cast ${name}`}
          title="Cast to a renderer"
          onClick={onCast}
        >
          <Cast />
          {labels ? "Cast" : null}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size={size}
        className={cn(iconClass, "text-destructive hover:bg-destructive/15 hover:text-destructive")}
        aria-label={labels ? undefined : `Kill ${name}`}
        title="Kill: force-stop this stream"
        onClick={onKill}
      >
        <X />
        {labels ? "Kill" : null}
      </Button>
    </div>
  );
}
