import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type PillTone = "ok" | "warn" | "bad" | "muted" | "accent";

const TONES: Record<PillTone, string> = {
  ok: "bg-success/15 text-success",
  warn: "bg-warning/15 text-warning",
  bad: "bg-destructive/15 text-destructive",
  muted: "bg-muted text-muted-foreground",
  accent: "bg-primary/15 text-primary",
};

/** A short state or kind in a tinted pill. The word carries the meaning, not the color. */
export function Pill({
  tone,
  title,
  className,
  children,
}: {
  tone: PillTone;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      data-tone={tone}
      title={title}
      className={cn(
        "inline-block max-w-full truncate align-middle rounded-full px-2 py-0.5 text-[11px] font-medium",
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
