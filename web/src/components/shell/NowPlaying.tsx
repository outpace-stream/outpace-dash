import { Link } from "@tanstack/react-router";
import { MonitorPlay } from "lucide-react";

import { usePlayer } from "@/components/player/PlayerProvider";
import { navLinkActiveClass, navLinkClass } from "@/components/shell/SectionNav";
import { streamFullName, streamLabel } from "@/lib/play/label";
import { cn } from "@/lib/utils";

/**
 * The stream playing in the browser, as a navigation entry to its Now playing page. Renders
 * nothing while no stream is open, so it appears with the player and goes when it closes.
 */
export function NowPlayingEntry({
  onNavigate,
  className,
}: {
  onNavigate?: () => void;
  className?: string;
}) {
  const { state } = usePlayer();
  const current = state.current;
  if (!current) return null;
  const label = streamLabel(current, state.heading);
  return (
    <nav aria-label="Now playing" className={className}>
      <Link
        to="/watch"
        onClick={onNavigate}
        title={streamFullName(current, state.heading)}
        data-testid="now-playing"
        className={cn(navLinkClass, "min-w-0")}
        activeProps={{ className: navLinkActiveClass }}
      >
        <MonitorPlay aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
            Now playing
          </span>
          <span className="truncate text-foreground">{label}</span>
        </span>
      </Link>
    </nav>
  );
}
