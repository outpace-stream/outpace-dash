import { RefreshCw } from "lucide-react";

import { SectionText } from "@/components/layout/Page";
import { Button } from "@/components/ui/button";
import { EngineRequestError, featureState, useEngineSummary } from "@/features/ops/api";
import { RelativeTime } from "@/features/ops/components";

import { type CastTargets, useCastTargets, useRefreshTargets } from "./api";

/**
 * Whether to ask an engine for renderers. An engine whose `GET /engine` summary reports
 * `cast: false` is never asked; one without the summary (older engines) is, and its bare 404
 * then says the same thing.
 */
export function useCastGate(engineId: string) {
  const summary = useEngineSummary(engineId);
  const feature = featureState(summary.data, "cast");
  const off = feature === false;
  const settled = !summary.isPending;
  const targets = useCastTargets(engineId, settled && !off);
  const unsupported =
    targets.error instanceof EngineRequestError && targets.error.kind === "unsupported";
  return { loading: !settled || (!off && targets.isPending), off, unsupported, targets };
}

export function CastOffNotice() {
  return (
    <SectionText>
      <span data-testid="cast-off">
        Casting is off on this engine. Set OUTPACE_ENABLE_CAST=1 on the engine, with an OUTPACE_BIND
        address renderers on its network can reach.
      </span>
    </SectionText>
  );
}

export function CastUnsupportedNotice() {
  return (
    <SectionText>
      <span data-testid="cast-off">
        This engine does not offer casting: it is off (OUTPACE_ENABLE_CAST) or the engine predates
        it.
      </span>
    </SectionText>
  );
}

/** When the engine last searched for renderers, from the age of its discovery cache. */
export function Discovered({ data }: { data: CastTargets }) {
  if (data.ageSecs === null) return null;
  const unix = Math.floor(data.receivedAt / 1000) - data.ageSecs;
  return (
    <span className="text-xs text-muted-foreground">
      Searched <RelativeTime unix={unix} />
    </span>
  );
}

/** Searches the engine's network again; a failure is shown next to the button. */
export function RefreshTargets({ engineId, disabled }: { engineId: string; disabled?: boolean }) {
  const refresh = useRefreshTargets(engineId);
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
      {refresh.isError ? (
        <span role="alert" className="text-xs text-destructive">
          Refresh failed: {refresh.error.message}
        </span>
      ) : null}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || refresh.isPending}
        onClick={() => refresh.mutate()}
      >
        <RefreshCw aria-hidden className={refresh.isPending ? "animate-spin" : undefined} />
        {refresh.isPending ? "Searching…" : "Refresh"}
      </Button>
    </span>
  );
}

/** "Example Corp Model X · 192.0.2.21", leaving out what the renderer did not report. */
export function targetDetail(target: {
  manufacturer: string | null;
  model: string | null;
  address: string | null;
}): string {
  const device = [target.manufacturer, target.model].filter(Boolean).join(" ");
  return [device, target.address].filter(Boolean).join(" · ");
}
