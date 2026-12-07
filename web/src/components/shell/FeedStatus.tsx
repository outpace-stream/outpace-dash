import { StatusDot } from "@/components/shell/StatusDot";
import { useEventFeed } from "@/lib/event-feed";
import { useEngineScope } from "@/lib/scope";

/**
 * The live event feed for the selected engine: followed through its `/events`, polled by the
 * dashboard server (engines without the route), or not followed right now.
 */
export function FeedStatus() {
  const feed = useEventFeed();
  const { engine } = useEngineScope();
  if (feed.connection === "unavailable" || !engine) return null;
  const link = feed.engines[engine.id];
  let text: string;
  let dot: "ok" | "warn" | "bad" | "unknown";
  if (feed.connection !== "open") {
    [text, dot] = ["Live updates reconnecting", "unknown"];
  } else if (link?.state === "connected") {
    [text, dot] = ["Live updates on", "ok"];
  } else if (link?.state === "unsupported") {
    [text, dot] = ["Live updates polled", "ok"];
  } else if (link?.state === "unreachable") {
    [text, dot] = ["Live updates off", "bad"];
  } else {
    [text, dot] = ["Live updates connecting", "warn"];
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <StatusDot state={dot} label="" />
      <span data-testid="feed-status" className="min-w-0 break-words">
        {text}
      </span>
    </span>
  );
}
