import { CopyIconButton } from "@/components/CopyButton";
import { Pill, type PillTone } from "@/components/Pill";
import type { Broadcast, SourceStatus } from "@/lib/broadcasts";
import { ingestLabel } from "@/lib/broadcasts";
import { cn } from "@/lib/utils";

function BroadcastStatePill({ state }: { state: string }) {
  return (
    <Pill tone={state === "ingesting" ? "ok" : "muted"}>
      {state === "ingesting" ? "Ingesting" : state === "idle" ? "Idle" : state}
    </Pill>
  );
}

export function IngestPill({ ingest }: { ingest: string | null }) {
  if (ingest === null) return null;
  return <Pill tone="accent">{ingestLabel(ingest)}</Pill>;
}

const SOURCE_TONE: Record<string, PillTone> = {
  streaming: "ok",
  connecting: "warn",
  backoff: "warn",
  blocked: "bad",
  failed: "bad",
  stopping: "muted",
};

function sourceDetail(source: SourceStatus): string {
  const parts = [`${source.attempts} attempt${source.attempts === 1 ? "" : "s"}`];
  if (source.lastError) parts.push(`last error ${source.lastError}`);
  if (source.retryInMs !== null) parts.push(`retry in ${Math.ceil(source.retryInMs / 1000)} s`);
  return parts.join(", ");
}

export function SourcePill({ source }: { source: SourceStatus | null }) {
  if (!source) return <Pill tone="muted">No source</Pill>;
  return (
    <Pill tone={SOURCE_TONE[source.state] ?? "muted"} title={sourceDetail(source)}>
      Source {source.state}
    </Pill>
  );
}

/** One line under the pills explaining a source that is not streaming. */
export function SourceNote({ source }: { source: SourceStatus | null }) {
  if (!source || source.state === "streaming") return null;
  return <p className="text-xs text-muted-foreground">{sourceDetail(source)}</p>;
}

const CATALOG_TEXT: Record<string, { tone: PillTone; label: string; title: string }> = {
  off: { tone: "muted", label: "Catalog off", title: "Not registered with the AceStream catalog" },
  pending: {
    tone: "warn",
    label: "Catalog pending",
    title: "Registration chosen; waits until the broadcast announces",
  },
  registered: { tone: "ok", label: "Registered", title: "Registered with the AceStream catalog" },
  disabled: {
    tone: "muted",
    label: "Catalog disabled",
    title: "Unavailable in private peer mode",
  },
};

export function CatalogPill({ catalog }: { catalog: string }) {
  const text = CATALOG_TEXT[catalog] ?? {
    tone: "muted" as PillTone,
    label: catalog,
    title: catalog,
  };
  return (
    <Pill tone={text.tone} title={text.title}>
      {text.label}
    </Pill>
  );
}

export function BroadcastPills({ broadcast }: { broadcast: Broadcast }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <BroadcastStatePill state={broadcast.state} />
      <IngestPill ingest={broadcast.ingest} />
      {broadcast.ingest === "pull" || broadcast.source ? (
        <SourcePill source={broadcast.source} />
      ) : null}
      <CatalogPill catalog={broadcast.catalog} />
    </div>
  );
}

/** A value in monospace that wraps rather than widening the page, with a copy button. */
export function CopyValue({
  value,
  label,
  className,
}: {
  value: string;
  label: string;
  className?: string;
}) {
  return (
    <span className={cn("flex min-w-0 items-start gap-1", className)}>
      <code className="min-w-0 flex-1 break-all py-1 font-mono text-xs select-all">{value}</code>
      <CopyIconButton text={value} label={label} />
    </span>
  );
}
