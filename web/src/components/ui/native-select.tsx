import { ChevronDown } from "lucide-react";
import type * as React from "react";

import { cn } from "@/lib/utils";

/**
 * A native `<select>` with the app's own chevron instead of the browser's arrow. `className`
 * styles the wrapper (width, text size, font), which the select inherits.
 */
function NativeSelect({
  className,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"select">, "size"> & { size?: "default" | "sm" }) {
  return (
    <span
      data-slot="native-select"
      className={cn(
        "relative inline-flex min-w-0 max-w-full text-foreground has-disabled:opacity-50",
        size === "sm" ? "text-xs" : "text-sm",
        className,
      )}
    >
      <select
        className={cn(
          "w-full min-w-0 cursor-pointer appearance-none truncate rounded-md border border-input bg-background shadow-xs outline-none transition-[color,box-shadow]",
          "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring",
          "aria-invalid:border-destructive disabled:cursor-not-allowed",
          size === "sm" ? "h-8 pr-7 pl-2" : "h-9 pr-9 pl-3",
        )}
        {...props}
      />
      <ChevronDown
        aria-hidden
        className={cn(
          "pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground",
          size === "sm" ? "right-2 size-3.5" : "right-3 size-4",
        )}
      />
    </span>
  );
}

export { NativeSelect };
