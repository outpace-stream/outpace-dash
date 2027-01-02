import { ChevronsUpDown, Link2, Server } from "lucide-react";
import { useState } from "react";

import { AddressDialog } from "@/components/AddressDialog";
import { RailTooltip } from "@/components/shell/RailTooltip";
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
import { useAddresses } from "@/lib/addresses";
import { type Engine, useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";
import { cn } from "@/lib/utils";

function engineStatus(engine: Engine) {
  return engine.reachable
    ? { state: "ok" as const, text: engine.version ? `v${engine.version}` : "reachable" }
    : { state: "bad" as const, text: "unreachable" };
}

function useScopeSummary() {
  const engines = useEngines();
  const { engine, label } = useEngineScope();

  if (engine) {
    const status = engineStatus(engine);
    return {
      label,
      detail: status.text,
      dot: status.state,
      dotLabel: engine.reachable ? "Reachable" : "Unreachable",
    };
  }
  const detail = engines.isError
    ? "engine list unavailable"
    : engines.isPending
      ? "loading"
      : "none configured";
  return { label, detail, dot: "unknown" as const, dotLabel: "Status unknown" };
}

/** Shows the address the engine's links use. Mounted only while the menu is open. */
function AddressItem({ engine, onOpen }: { engine: Engine; onOpen: () => void }) {
  const addresses = useAddresses(engine);
  return (
    <DropdownMenuItem onSelect={onOpen}>
      <Link2 aria-hidden />
      <span className="flex min-w-0 flex-col">
        <span>Address in links…</span>
        <span className="break-all font-mono text-xs text-muted-foreground">
          {addresses?.selected.base}
        </span>
      </span>
    </DropdownMenuItem>
  );
}

/**
 * The engine picker, which also holds the engine's address setting: a card in the sidebar, a compact
 * button in the phone top bar, or (`rail`) an icon with the status dot in the collapsed sidebar
 * rail, named by a tooltip.
 */
export function EngineSwitcher({ variant }: { variant: "sidebar" | "compact" | "rail" }) {
  const engines = useEngines();
  const { engine: current, engineId, setScope } = useEngineScope();
  const [addressOpen, setAddressOpen] = useState(false);
  const summary = useScopeSummary();
  const list = engines.data?.engines ?? [];

  return (
    <>
      <DropdownMenu>
        <RailTooltip
          show={variant === "rail"}
          label={`Engine: ${summary.label}, ${summary.detail}`}
        >
          <DropdownMenuTrigger asChild>
            {variant === "rail" ? (
              <button
                type="button"
                aria-label={`Engine: ${summary.label}, ${summary.detail}. Change engine`}
                className="relative flex size-10 shrink-0 items-center justify-center rounded-lg border bg-panel2 text-muted-foreground outline-none transition-colors hover:border-primary/40 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                <Server aria-hidden className="size-4" />
                <StatusDot
                  state={summary.dot}
                  label={summary.dotLabel}
                  className="absolute top-1.5 right-1.5"
                />
              </button>
            ) : (
              <button
                type="button"
                aria-label={`Engine: ${summary.label}, ${summary.detail}. Change engine`}
                className={cn(
                  "flex min-w-0 items-center gap-2 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring",
                  variant === "sidebar" &&
                    "min-h-11 flex-1 rounded-lg border bg-panel2 px-2.5 py-1.5 hover:border-primary/40",
                  variant === "compact" &&
                    "max-w-[60%] rounded-lg px-2 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {variant === "sidebar" ? (
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                      <StatusDot state={summary.dot} label={summary.dotLabel} />
                      <span className="truncate">{summary.label}</span>
                    </span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {summary.detail}
                    </span>
                  </span>
                ) : (
                  <span className="flex min-w-0 items-center gap-2">
                    <StatusDot state={summary.dot} label={summary.dotLabel} />
                    <span className="truncate">{summary.label}</span>
                  </span>
                )}
                <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              </button>
            )}
          </DropdownMenuTrigger>
        </RailTooltip>
        <DropdownMenuContent
          align={variant === "sidebar" ? "start" : "end"}
          side={variant === "sidebar" ? "top" : variant === "rail" ? "right" : "bottom"}
          className="w-64"
        >
          <DropdownMenuLabel className="text-xs text-muted-foreground">Engine</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={engineId ?? ""} onValueChange={(value) => setScope(value)}>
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
          {current ? (
            <>
              <DropdownMenuSeparator />
              <AddressItem engine={current} onOpen={() => setAddressOpen(true)} />
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {current ? (
        <AddressDialog engine={current} open={addressOpen} onClose={() => setAddressOpen(false)} />
      ) : null}
    </>
  );
}
