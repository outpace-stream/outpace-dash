import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type Tone = "ok" | "warn" | "bad" | "neutral" | "info";

/** Dot color of each tone. */
export const TONE_DOT: Record<Tone, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  neutral: "bg-muted-foreground",
  info: "bg-primary",
};

/** A state as a dot and a word. The word carries the meaning; the color only helps to scan. */
export function Status({
  tone,
  title,
  children,
}: {
  tone: Tone;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span
      data-tone={tone}
      title={title}
      className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-sm"
    >
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone])} />
      <span>{children}</span>
    </span>
  );
}
