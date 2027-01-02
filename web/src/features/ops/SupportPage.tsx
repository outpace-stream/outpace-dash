import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { Notice } from "@/components/layout/Notice";
import { Page, rowClass, Section, SectionText } from "@/components/layout/Page";
import type { Tone } from "@/components/layout/Status";
import { Status } from "@/components/layout/Status";
import { Button } from "@/components/ui/button";
import {
  engineRequest,
  featureState,
  opsKeys,
  type SupportSource,
  type SupportState,
  supportCanStart,
  supportCommandPath,
  useEngineSummary,
  useSupportSources,
} from "./api";
import { ConfirmButton, EngineGroups, RequestError } from "./components";
import { formatBytes, formatDuration } from "./format";

export const SUPPORT_TONE: Record<SupportState, Tone> = {
  running: "ok",
  starting: "info",
  retrying: "warn",
  stopped: "neutral",
  error: "bad",
  unknown: "neutral",
};

function SupportRow({ engineId, source }: { engineId: string; source: SupportSource }) {
  const client = useQueryClient();
  const command = useMutation({
    mutationFn: (action: "start" | "stop") =>
      engineRequest(engineId, supportCommandPath(source.name, action), { method: "POST" }),
    onSettled: () => client.invalidateQueries({ queryKey: opsKeys.route(engineId, "/support") }),
  });
  const canStart = supportCanStart(source.state);
  const busy = command.isPending || source.transitionPending;

  const detail = [
    source.attempts === null
      ? null
      : `${source.attempts} ${source.attempts === 1 ? "attempt" : "attempts"}`,
    `${formatBytes(source.downloaded)} emitted`,
    source.retryMs ? `retries after ${formatDuration(source.retryMs / 1000)}` : null,
  ].filter(Boolean);

  return (
    <li data-support={source.name}>
      <div className={rowClass}>
        <div className="min-w-0 flex-1">
          <p className="break-all font-mono text-sm font-medium">{source.name}</p>
          <p className="text-xs text-muted-foreground">
            {detail.join(", ")}
            {source.reason ? (
              <>
                , reason{" "}
                <code className="break-all font-mono text-foreground">{source.reason}</code>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <span className="flex gap-3 sm:min-w-24">
            <Status tone={SUPPORT_TONE[source.state]}>{source.state}</Status>
            {source.transitionPending ? <Status tone="info">pending</Status> : null}
          </span>
          <span className="flex justify-end sm:min-w-28">
            {canStart ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => command.mutate("start")}
              >
                <Play />
                {command.isPending ? "Starting…" : source.state === "error" ? "Restart" : "Start"}
              </Button>
            ) : (
              <ConfirmButton
                label="Stop"
                confirmLabel={`Stop ${source.name}`}
                pending={command.isPending}
                disabled={busy}
                onConfirm={() => command.mutate("stop")}
              />
            )}
          </span>
        </div>
      </div>
      {command.isError ? (
        <div className="pb-3">
          <Notice tone="bad" role="alert">
            {command.variables === "start" ? "Start" : "Stop"} failed: {command.error.message}
          </Notice>
        </div>
      ) : null}
    </li>
  );
}

function EngineSupport({ engineId }: { engineId: string }) {
  const summary = useEngineSummary(engineId);
  const feature = featureState(summary.data, "support_sources");
  const support = useSupportSources(engineId);

  if (support.isPending) return <SectionText>Loading support sources…</SectionText>;
  if (support.isError) return <RequestError error={support.error} />;
  if (support.data.length === 0) {
    return (
      <SectionText>
        {feature === false
          ? "Support sources are off on this engine. Declare them with OUTPACE_SUPPORT_SOURCES (needs inbound serving and seeding)."
          : "No support sources are declared on this engine."}
      </SectionText>
    );
  }
  const running = support.data.filter((item) => item.state === "running").length;
  return (
    <Section
      testId="support-sources"
      title="Declared on this engine"
      count={`${running} of ${support.data.length} running`}
    >
      <ul className="flex min-w-0 flex-col divide-y">
        {support.data.map((source) => (
          <SupportRow key={source.name} engineId={engineId} source={source} />
        ))}
      </ul>
      <p className="border-t pt-3 text-xs text-muted-foreground">
        Stopping releases the support pin; real viewers keep watching. Start and stop are not saved:
        a restart applies the engine's declarations again.
      </p>
    </Section>
  );
}

export function SupportSourcesView() {
  return <EngineGroups>{(engineId) => <EngineSupport engineId={engineId} />}</EngineGroups>;
}

/** The /support route's page; loaded on demand by the router. */
export function SupportPage() {
  return (
    <Page path="/support">
      <SupportSourcesView />
    </Page>
  );
}
