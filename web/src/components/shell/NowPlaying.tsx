import { useNavigate, useRouterState } from "@tanstack/react-router";
import { MonitorPlay } from "lucide-react";

import { usePlayer, useWatchHref } from "@/components/player/PlayerProvider";
import { RailTooltip } from "@/components/shell/RailTooltip";
import { navLinkActiveClass, navLinkClass, navRailClass } from "@/components/shell/SectionNav";
import { streamFullName, streamLabel } from "@/lib/play/label";
import { WATCH_PATH } from "@/lib/play/search";
import { isInline } from "@/lib/player-controller";
import { cn } from "@/lib/utils";

/**
 * The streams playing in the browser, each a navigation entry that docks it on the Now playing
 * page. Renders nothing while no stream is open, so it appears with the player and goes when it
 * closes. Long lists scroll. In the collapsed sidebar rail (`rail`) an entry is an icon with the
 * stream in a tooltip.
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
  const { state, dock } = usePlayer();
  const navigate = useNavigate();
  const watchHref = useWatchHref();
  const onPage = useRouterState({ select: ({ location }) => location.pathname === WATCH_PATH });
  const { players } = state;
  if (players.length === 0) return null;
  const several = players.length > 1;
  return (
    <nav aria-label="Now playing" className={className}>
      {several && !rail ? (
        <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
          Now playing ({players.length})
        </p>
      ) : null}
      <div className="flex max-h-40 min-w-0 flex-col overflow-y-auto">
        {players.map((player) => {
          const label = streamLabel(player);
          const fullName = streamFullName(player);
          // Of several, only the docked one is what the page shows.
          const here = onPage && (!several || isInline(state, player.id));
          return (
            <RailTooltip key={player.id} show={rail} label={`Now playing: ${fullName}`}>
              {/* A plain link: every entry leads to the same page, and the router's own would mark
                  them all as the current one. Its address opens the stream in a new tab. */}
              <a
                href={watchHref(player)}
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  dock(player.id);
                  void navigate({ to: WATCH_PATH });
                  onNavigate?.();
                }}
                title={rail ? undefined : fullName}
                data-testid="now-playing"
                aria-current={here ? "page" : undefined}
                className={cn(
                  navLinkClass,
                  "min-w-0 shrink-0 focus-visible:ring-inset",
                  several && "py-1.5",
                  rail && navRailClass,
                  here && navLinkActiveClass,
                )}
              >
                <MonitorPlay aria-hidden className="size-4 shrink-0 text-primary" />
                {rail ? (
                  <span className="sr-only">Now playing: {label}</span>
                ) : (
                  <span className="flex min-w-0 flex-1 flex-col leading-tight">
                    {several ? null : (
                      <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/70">
                        Now playing
                      </span>
                    )}
                    <span className="truncate text-foreground">{label}</span>
                  </span>
                )}
              </a>
            </RailTooltip>
          );
        })}
      </div>
    </nav>
  );
}
