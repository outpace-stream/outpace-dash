import { StatusDot } from "@/components/shell/StatusDot";
import { useHealth } from "@/lib/health";

/** Reachability of the dashboard's own server. */
export function ServerStatus() {
  const health = useHealth();
  const state = health.isPending ? "checking" : health.isError ? "unreachable" : "online";
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <StatusDot
        state={state === "online" ? "ok" : state === "unreachable" ? "bad" : "unknown"}
        label=""
      />
      <span data-testid="server-status" className="min-w-0 break-words">
        Dashboard server {state}
        {health.data ? ` (v${health.data.version})` : ""}
      </span>
    </span>
  );
}
