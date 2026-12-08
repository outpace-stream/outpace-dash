import { Link } from "@tanstack/react-router";
import { MonitorPlay } from "lucide-react";

import { usePlayer } from "@/components/player/PlayerProvider";
import { RailTooltip } from "@/components/shell/RailTooltip";
import { navLinkActiveClass, navLinkClass, navRailClass } from "@/components/shell/SectionNav";
import { streamFullName, streamLabel } from "@/lib/play/label";
import { cn } from "@/lib/utils";

/**
 * The stream playing in the browser, as a navigation entry to its Now playing page. Renders
 * nothing while no stream is open, so it appears with the player and goes when it closes. In the
 * collapsed sidebar rail (`rail`) it is an icon with the stream in a tooltip.
 */
export function NowPlayingEntry({
  onNavigate,
  rail = false,
  className,
}: {
  onNavigate?: () => void;
  rail?: boolean;
  className?: string;
}) {
  const { state } = usePlayer();
  const current = state.current;
  if (!current) return null;
  const label = streamLabel(current, state.heading);
  const fullName = streamFullName(current, state.heading);
  return (
    <nav aria-label="Now playing" className={className}>
      <RailTooltip show={rail} label={`Now playing: ${fullName}`}>
        <Link
          to="/watch"
          onClick={onNavigate}
          title={rail ? undefined : fullName}
          data-testid="now-playing"
          className={cn(navLinkClass, "min-w-0", rail && navRailClass)}
          activeProps={{ className: navLinkActiveClass }}
        >
          <MonitorPlay aria-hidden className="size-4 shrink-0 text-primary" />
          {rail ? (
            <span className="sr-only">Now playing: {label}</span>
          ) : (
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
                Now playing
              </span>
              <span className="truncate text-foreground">{label}</span>
            </span>
          )}
        </Link>
      </RailTooltip>
    </nav>
  );
}
