import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Play } from "lucide-react";
import type { ReactNode } from "react";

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
import {
  ConfirmButton,
  EngineGroups,
  Field,
  Fields,
  Notice,
  RequestError,
  SectionCard,
  StatusPill,
  type Tone,
} from "./components";
import { formatBytes, formatDuration } from "./format";
import { OpsPage } from "./OpsPage";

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

  return (
    <li
      data-support={source.name}
      className="flex min-w-0 flex-col gap-2 rounded-lg border bg-background/40 p-3"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 break-all font-mono text-sm font-medium">{source.name}</span>
          <StatusPill tone={SUPPORT_TONE[source.state]}>{source.state}</StatusPill>
          {source.transitionPending ? <StatusPill tone="info">pending</StatusPill> : null}
        </div>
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
      </div>
      <Fields>
        <Field label="Reason">
          {source.reason ? (
            <code className="break-all font-mono text-xs">{source.reason}</code>
          ) : (
            <span className="text-muted-foreground">none</span>
          )}
        </Field>
        <Field label="Attempts">{source.attempts ?? "–"}</Field>
        <Field label="Emitted">{formatBytes(source.downloaded)}</Field>
        <Field label="Retry delay">
          {source.retryMs ? formatDuration(source.retryMs / 1000) : "none"}
        </Field>
      </Fields>
      {command.isError ? (
        <Notice tone="bad" role="alert">
          {command.variables === "start" ? "Start" : "Stop"} failed: {command.error.message}
        </Notice>
      ) : null}
    </li>
  );
}

function EngineSupport({ engineId }: { engineId: string }) {
  const summary = useEngineSummary(engineId);
  const feature = featureState(summary.data, "support_sources");
  const support = useSupportSources(engineId);

  let body: ReactNode;
  if (support.isPending) {
    body = <Notice>Loading support sources…</Notice>;
  } else if (support.isError) {
    body = <RequestError error={support.error} />;
  } else if (support.data.length === 0) {
    body = (
      <Notice>
        {feature === false
          ? "Support sources are off on this engine. Declare them with OUTPACE_SUPPORT_SOURCES (needs inbound serving and seeding)."
          : "No support sources are declared on this engine."}
      </Notice>
    );
  } else {
    body = (
      <>
        <ul className="flex min-w-0 flex-col gap-2">
          {support.data.map((source) => (
            <SupportRow key={source.name} engineId={engineId} source={source} />
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Stopping releases the support pin; real viewers keep watching. Start and stop are not
          saved: a restart applies the engine's declarations again.
        </p>
      </>
    );
  }

  const count = support.data?.length;
  return (
    <SectionCard
      testId="support-card"
      title="Support sources"
      action={
        count !== undefined && count > 0 ? (
          <StatusPill tone="neutral">
            {support.data?.filter((item) => item.state === "running").length} of {count} running
          </StatusPill>
        ) : feature === false ? (
          <StatusPill tone="neutral">off</StatusPill>
        ) : null
      }
    >
      {body}
    </SectionCard>
  );
}

export function SupportSourcesView() {
  return <EngineGroups>{(engineId) => <EngineSupport engineId={engineId} />}</EngineGroups>;
}

/** The /support route's page; loaded on demand by the router. */
export function SupportPage() {
  return (
    <OpsPage path="/support">
      <SupportSourcesView />
    </OpsPage>
  );
}
