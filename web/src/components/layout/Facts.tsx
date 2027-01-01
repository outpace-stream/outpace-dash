import type { ReactNode } from "react";

/**
 * Label and value pairs split by hairlines: one column, two once there is 48rem of room. Each row
 * draws its top line; the first one covers the heading's.
 */
export function Facts({ children }: { children: ReactNode }) {
  return (
    <div className="@container min-w-0">
      <dl className="-mt-px grid min-w-0 grid-cols-1 gap-x-12 @3xl:grid-cols-2">{children}</dl>
    </div>
  );
}

/** One pair. Plain text for normal values; a `Status` only where the value can be wrong. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-9 min-w-0 items-center justify-between gap-4 border-t py-0.5">
      <dt className="shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center justify-end gap-1 text-right text-sm tabular-nums">
        {children}
      </dd>
    </div>
  );
}
