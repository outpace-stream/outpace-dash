import { ChevronsUpDown, Layers } from "lucide-react";

import { StatusDot } from "@/components/shell/StatusDot";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { type Engine, useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";
import { cn } from "@/lib/utils";

/** Radio value for "All engines"; the colon can never appear in an engine id. */
const ALL_VALUE = "all:";

function engineStatus(engine: Engine) {
  return engine.reachable
    ? { state: "ok" as const, text: engine.version ? `v${engine.version}` : "reachable" }
    : { state: "bad" as const, text: "unreachable" };
}

function useScopeSummary() {
  const engines = useEngines();
  const { engineId, engine, label } = useEngineScope();
  const list = engines.data?.engines ?? [];

  if (engineId !== null) {
    if (engine) {
      const status = engineStatus(engine);
      return {
        label,
        detail: status.text,
        dot: status.state,
        dotLabel: engine.reachable ? "Reachable" : "Unreachable",
      };
    }
    return { label, detail: "checking", dot: "unknown" as const, dotLabel: "Status unknown" };
  }
  if (engines.isError) {
    return {
      label,
      detail: "engine list unavailable",
      dot: "unknown" as const,
      dotLabel: "Status unknown",
    };
  }
  if (engines.isPending) {
    return { label, detail: "loading", dot: "unknown" as const, dotLabel: "Status unknown" };
  }
  const reachable = list.filter((item) => item.reachable).length;
  return {
    label,
    detail: `${list.length} ${list.length === 1 ? "engine" : "engines"} · ${reachable} reachable`,
    dot:
      list.length === 0
        ? ("unknown" as const)
        : reachable === list.length
          ? ("ok" as const)
          : reachable === 0
            ? ("bad" as const)
            : ("warn" as const),
    dotLabel:
      list.length === 0
        ? "No engines"
        : reachable === list.length
          ? "All reachable"
          : reachable === 0
            ? "None reachable"
            : "Some unreachable",
  };
}

export function EngineSwitcher({ variant }: { variant: "sidebar" | "compact" }) {
  const engines = useEngines();
  const { engineId, setScope } = useEngineScope();
  const summary = useScopeSummary();
  const list = engines.data?.engines ?? [];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Engine scope: ${summary.label}, ${summary.detail}. Change engine`}
          className={cn(
            "flex min-w-0 items-center gap-2 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
            variant === "sidebar" &&
              "w-full rounded-xl border bg-panel2 px-3 py-2 hover:border-primary/40",
            variant === "compact" &&
              "max-w-[60%] rounded-lg px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          {variant === "sidebar" ? (
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-[11px] text-muted-foreground">Engine</span>
              <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                <StatusDot state={summary.dot} label={summary.dotLabel} />
                <span className="truncate">{summary.label}</span>
              </span>
              <span className="truncate text-[11px] text-muted-foreground">{summary.detail}</span>
            </span>
          ) : (
            <span className="flex min-w-0 items-center gap-2">
              <StatusDot state={summary.dot} label={summary.dotLabel} />
              <span className="truncate">{summary.label}</span>
            </span>
          )}
          <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={variant === "sidebar" ? "start" : "end"} className="w-64">
        <DropdownMenuLabel className="text-xs text-muted-foreground">
          Engine scope
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={engineId ?? ALL_VALUE}
          onValueChange={(value) => setScope(value === ALL_VALUE ? null : value)}
        >
          <DropdownMenuRadioItem value={ALL_VALUE}>
            <Layers aria-hidden className="size-4" />
            <span className="flex-1">All engines</span>
            {engines.data ? (
              <span className="text-xs text-muted-foreground">{list.length}</span>
            ) : null}
          </DropdownMenuRadioItem>
          {list.length > 0 ? <DropdownMenuSeparator /> : null}
          {list.map((engine) => {
            const status = engineStatus(engine);
            return (
              <DropdownMenuRadioItem key={engine.id} value={engine.id}>
                <StatusDot
                  state={status.state}
                  label={engine.reachable ? "Reachable" : "Unreachable"}
                />
                <span className="min-w-0 flex-1 truncate">{engine.name}</span>
                <span
                  className={cn(
                    "text-xs",
                    engine.reachable ? "text-muted-foreground" : "text-destructive",
                  )}
                >
                  {status.text}
                </span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
        {engines.isError ? (
          <DropdownMenuItem disabled>Engine list unavailable</DropdownMenuItem>
        ) : null}
        {engines.data && list.length === 0 ? (
          <DropdownMenuItem disabled>No engines configured</DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
