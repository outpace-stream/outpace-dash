import type { ReactNode } from "react";

/** Small pieces shared by the detail tabs (Peers, Pieces, Log) and the served-peers list. */

export function Message({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p data-testid={testId} className="text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** An engine that predates a per-stream route (a bare 404 while `/status` knows the stream). */
export function Unsupported({ what, route }: { what: string; route: string }) {
  return (
    <div data-testid={`${route}-unsupported`} className="text-sm">
      <p className="font-medium">Not available on this engine version</p>
      <p className="text-muted-foreground">
        The {what} (<code className="font-mono">/streams/…/{route}</code>) needs a newer Outpace
        engine.
      </p>
    </div>
  );
}
