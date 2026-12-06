import { StatusDot } from "@/components/shell/StatusDot";
import { useEngines } from "@/lib/engines";
import { type EngineLink, useEventFeed } from "@/lib/event-feed";

function live(link: EngineLink | undefined) {
  return link?.state === "connected" || link?.state === "unsupported";
}

/**
 * The live event feed: how many configured engines the dashboard server currently follows
 * (through their `/events`, or by polling engines without it).
 */
export function FeedStatus() {
  const feed = useEventFeed();
  const engines = useEngines();
  const list = engines.data?.engines ?? [];
  if (feed.connection === "unavailable" || list.length === 0) return null;
  const following = list.filter((engine) => live(feed.engines[engine.id])).length;
  const polled = list.filter((engine) => feed.engines[engine.id]?.state === "unsupported").length;
  const text =
    feed.connection !== "open"
      ? "Live updates reconnecting"
      : `Live updates ${following}/${list.length}${polled > 0 ? ` (${polled} polled)` : ""}`;
  const dot =
    feed.connection !== "open"
      ? "unknown"
      : following === list.length
        ? "ok"
        : following === 0
          ? "bad"
          : "warn";
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <StatusDot state={dot} label="" />
      <span data-testid="feed-status" className="min-w-0 break-words">
        {text}
      </span>
    </span>
  );
}
