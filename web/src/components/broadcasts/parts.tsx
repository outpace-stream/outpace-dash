import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import type { Broadcast, SourceStatus } from "@/lib/broadcasts";
import { ingestLabel } from "@/lib/broadcasts";
import { cn } from "@/lib/utils";

export type Tone = "ok" | "warn" | "bad" | "muted" | "accent";

export function Pill({
  tone,
  children,
  title,
}: {
  tone: Tone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex max-w-full items-center gap-1 truncate rounded-full border px-2 py-0.5 text-xs font-medium",
        tone === "ok" && "border-success/30 bg-success/10 text-success",
        tone === "warn" && "border-warning/30 bg-warning/10 text-warning",
        tone === "bad" && "border-destructive/30 bg-destructive/10 text-destructive",
        tone === "muted" && "bg-muted text-muted-foreground",
        tone === "accent" && "border-primary/30 bg-primary/10 text-primary",
      )}
    >
      {children}
    </span>
  );
}

export function StatePill({ state }: { state: string }) {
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

const SOURCE_TONE: Record<string, Tone> = {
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

const CATALOG_TEXT: Record<string, { tone: Tone; label: string; title: string }> = {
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
  const text = CATALOG_TEXT[catalog] ?? { tone: "muted" as Tone, label: catalog, title: catalog };
  return (
    <Pill tone={text.tone} title={text.title}>
      {text.label}
    </Pill>
  );
}

export function BroadcastPills({ broadcast }: { broadcast: Broadcast }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <StatePill state={broadcast.state} />
      <IngestPill ingest={broadcast.ingest} />
      {broadcast.ingest === "pull" || broadcast.source ? (
        <SourcePill source={broadcast.source} />
      ) : null}
      <CatalogPill catalog={broadcast.catalog} />
    </div>
  );
}

/**
 * Copies text. `navigator.clipboard` needs a secure context, which a dashboard on a LAN address
 * over plain HTTP is not, so a hidden textarea and `execCommand` stand in there.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  text,
  label,
  className,
}: {
  text: string;
  /** Accessible name, for example "Copy content id". */
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn("size-7", className)}
      aria-label={copied ? "Copied" : copied === false ? "Copy failed" : label}
      title={copied ? "Copied" : copied === false ? "Copy failed, select the text instead" : label}
      onClick={async () => setCopied(await copyText(text))}
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </Button>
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
      <code className="min-w-0 flex-1 break-all rounded bg-muted px-1.5 py-1 font-mono text-xs select-all">
        {value}
      </code>
      <CopyButton text={value} label={label} />
    </span>
  );
}

/** A short id: the first characters, with the full value available to copy. */
export function ShortId({ value, label }: { value: string; label: string }) {
  if (!value) return <span className="text-muted-foreground">-</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1">
      <code className="truncate font-mono text-xs" title={value}>
        {value.length > 16 ? `${value.slice(0, 12)}…` : value}
      </code>
      <CopyButton text={value} label={label} />
    </span>
  );
}
