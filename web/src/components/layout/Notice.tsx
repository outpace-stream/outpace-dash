import { Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A message on the page: warnings and errors in a box, information as plain text. */
export function Notice({
  tone = "info",
  children,
  role,
}: {
  tone?: "info" | "warn" | "bad";
  children: ReactNode;
  role?: "status" | "alert";
}) {
  const Icon = tone === "info" ? Info : TriangleAlert;
  return (
    <div
      role={role}
      data-notice={tone}
      className={cn(
        "flex min-w-0 items-start gap-2 text-sm",
        tone === "info" && "text-muted-foreground",
        tone !== "info" && "rounded-lg border px-3 py-2",
        tone === "warn" && "border-warning/30 bg-warning/10 text-foreground",
        tone === "bad" && "border-destructive/30 bg-destructive/10 text-foreground",
      )}
    >
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "warn" && "text-warning",
          tone === "bad" && "text-destructive",
        )}
      />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}
