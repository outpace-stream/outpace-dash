import { cn } from "@/lib/utils";

export type DotState = "ok" | "warn" | "bad" | "unknown";

/**
 * Status dot with a text alternative for screen readers. Shape is a second cue next to hue (ok and
 * bad are hard to tell apart with deuteranopia): ok is a filled circle, warn a filled diamond, bad
 * a hollow ring and unknown a small muted circle.
 */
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
          "size-2",
          state === "ok" && "rounded-full bg-success shadow-[0_0_0_3px] shadow-success/15",
          state === "warn" &&
            "size-[7px] rotate-45 rounded-[1px] bg-warning shadow-[0_0_0_3px] shadow-warning/15",
          state === "bad" &&
            "rounded-full border-2 border-destructive shadow-[0_0_0_3px] shadow-destructive/15",
          state === "unknown" && "size-1.5 rounded-full bg-muted-foreground",
        )}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}
