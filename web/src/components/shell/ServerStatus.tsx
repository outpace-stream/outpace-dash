import { StatusDot } from "@/components/shell/StatusDot";
import { useHealth } from "@/lib/health";

/**
 * Reachability of the dashboard's own server: a line of text, or (`dot`, for the collapsed sidebar
 * rail) the dot alone with the text for screen readers.
 */
export function ServerStatus({ dot = false }: { dot?: boolean }) {
  const health = useHealth();
  const state = health.isPending ? "checking" : health.isError ? "unreachable" : "online";
  const dotState = state === "online" ? "ok" : state === "unreachable" ? "bad" : "unknown";
  const text = `Dashboard server ${state}${health.data ? ` (v${health.data.version})` : ""}`;
  if (dot) return <StatusDot state={dotState} label={text} />;
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <StatusDot state={dotState} label="" />
      <span data-testid="server-status" className="min-w-0 break-words">
        {text}
      </span>
    </span>
  );
}
