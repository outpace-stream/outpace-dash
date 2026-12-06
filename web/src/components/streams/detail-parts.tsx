import type { ReactNode } from "react";

/** Small pieces shared by the lazily loaded detail tabs (Pieces, Log). */

export function Message({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

/** An engine that predates a per-stream route (a bare 404 while `/status` knows the stream). */
export function Unsupported({ what, route }: { what: string; route: string }) {
  return (
    <div data-testid={`${route}-unsupported`} className="rounded-lg border px-3 py-2 text-sm">
      <p className="font-medium">Not available on this engine version</p>
      <p className="text-muted-foreground">
        The {what} (<code className="font-mono">/streams/…/{route}</code>) needs a newer Outpace
        engine.
      </p>
    </div>
  );
}
