import { ExternalLink, MonitorPlay, Power } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { Engine } from "@/lib/engines";
import { publicUrl, streamPath, vlcLink } from "@/lib/play/api";
import { cn } from "@/lib/utils";

export type StreamAction = "watch" | "start";

/** Why Open in VLC is disabled for `engine`, or null when it has a public URL. */
export function vlcUnavailable(engine: Engine): string | null {
  return engine.publicUrl
    ? null
    : `${engine.name} has no public URL in the dashboard config, so VLC has no address to open. Add public_url to its [[engine]] entry.`;
}

/**
 * The three ways to open a stream, shared by the Play form, the history and search results:
 * **Start headless** (warm it up on the engine with no viewer), **Watch in browser** (the shared
 * player, in the stream's own tab) and **Open in VLC** (a `vlc://` link to the engine's public
 * URL, which also starts it on the engine).
 */
export function StreamActions({
  engine,
  network,
  selector,
  onAction,
  disabled = false,
  startDisabled = false,
  compact = false,
  submit = false,
  label,
  className,
}: {
  engine: Engine | null;
  network: string;
  /** null while the input is not a valid stream: Open in VLC needs one. */
  selector: string | null;
  onAction: (action: StreamAction) => void;
  disabled?: boolean;
  /** A start already in flight. */
  startDisabled?: boolean;
  /** Short labels, for rows; the accessible names stay the long ones. */
  compact?: boolean;
  /** Watch in browser submits the surrounding form instead of calling `onAction`. */
  submit?: boolean;
  /** Names the stream in the accessible names of compact buttons, for example its title. */
  label?: string;
  className?: string;
}) {
  const off = disabled || engine === null;
  const url =
    engine && selector ? publicUrl(engine.publicUrl, streamPath(network, selector)) : null;
  const noVlc = engine ? vlcUnavailable(engine) : null;
  const named = (text: string) => (compact && label ? `${text}: ${label}` : text);
  const size = compact ? "sm" : "default";
  return (
    <div className={cn("flex flex-wrap gap-2", className)}>
      <Button
        type={submit ? "submit" : "button"}
        size={size}
        disabled={off}
        aria-label={named("Watch in browser")}
        onClick={submit ? undefined : () => onAction("watch")}
      >
        <MonitorPlay aria-hidden />
        {compact ? "Watch" : "Watch in browser"}
      </Button>
      <Button
        type="button"
        size={size}
        variant="outline"
        disabled={off || startDisabled}
        aria-label={named("Start headless")}
        onClick={() => onAction("start")}
      >
        <Power aria-hidden />
        {compact ? "Start" : "Start headless"}
      </Button>
      {url && !off ? (
        <Button asChild size={size} variant="outline">
          <a href={vlcLink(url)} aria-label={named("Open in VLC")}>
            <ExternalLink aria-hidden />
            {compact ? "VLC" : "Open in VLC"}
          </a>
        </Button>
      ) : (
        <Button
          type="button"
          size={size}
          variant="outline"
          disabled
          aria-label={named("Open in VLC")}
          title={off || selector === null ? undefined : (noVlc ?? undefined)}
        >
          <ExternalLink aria-hidden />
          {compact ? "VLC" : "Open in VLC"}
        </Button>
      )}
    </div>
  );
}
