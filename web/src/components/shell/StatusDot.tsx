import { cn } from "@/lib/utils";

export type DotState = "ok" | "warn" | "bad" | "unknown";

/** Colored status dot with a text alternative for screen readers. */
export function StatusDot({
  state,
  label,
  className,
}: {
  state: DotState;
  label: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex shrink-0 items-center", className)}>
      <span
        aria-hidden
        data-state={state}
        className={cn(
          "size-2 rounded-full",
          state === "ok" && "bg-success shadow-[0_0_0_3px] shadow-success/15",
          state === "warn" && "bg-warning shadow-[0_0_0_3px] shadow-warning/15",
          state === "bad" && "bg-destructive shadow-[0_0_0_3px] shadow-destructive/15",
          state === "unknown" && "bg-muted-foreground",
        )}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}
