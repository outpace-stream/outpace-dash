import { Link } from "@tanstack/react-router";

import { useEngines } from "@/lib/engines";
import { isMixedContent } from "@/lib/play/mixed";
import { cn } from "@/lib/utils";

import {
  type ConfigValue,
  type EngineRequestError,
  type EngineSummary,
  useEngineHealth,
  useEngineSummary,
} from "./api";
import {
  EngineGroups,
  Field,
  Fields,
  Notice,
  RequestError,
  SectionCard,
  StatusPill,
} from "./components";
import { formatBytes, formatDuration, humanizeKey } from "./format";
import { OpsPage } from "./OpsPage";

function HealthPill({ engineId }: { engineId: string }) {
  const health = useEngineHealth(engineId);
  if (health.isPending) return <StatusPill tone="neutral">checking</StatusPill>;
  if (health.isError) {
    const unreachable = (health.error as EngineRequestError).kind === "unreachable";
    return (
      <StatusPill tone="bad" title={health.error.message}>
        {unreachable ? "unreachable" : "unhealthy"}
      </StatusPill>
    );
  }
  return <StatusPill tone="ok">healthy</StatusPill>;
}

function OverviewCard({
  engineId,
  summary,
  fallbackVersion,
}: {
  engineId: string;
  summary: EngineSummary | null;
  fallbackVersion: string | null;
}) {
  const build = summary?.build;
  const sessions = summary?.sessions;
  const max = sessions?.maxSessions ?? null;
  const occupied = sessions?.occupiedSessions ?? null;
  const full = max !== null && occupied !== null && occupied >= max;
  return (
    <SectionCard
      testId="engine-overview"
      title="Overview"
      action={<HealthPill engineId={engineId} />}
    >
      <Fields>
        <Field label="Version">
          <span className="break-all font-mono text-xs">
            {summary?.version ?? fallbackVersion ?? "–"}
          </span>
        </Field>
        <Field label="Uptime">{formatDuration(summary?.uptimeSeconds ?? null)}</Field>
        {build ? (
          <>
            <Field label="Platform">
              {[build.os, build.arch].filter(Boolean).join(" / ") || "–"}
            </Field>
            <Field label="Build">
              {build.debug === true ? (
                <StatusPill tone="warn">debug</StatusPill>
              ) : (
                <StatusPill tone="neutral">release</StatusPill>
              )}
              {build.srt_support === true ? <StatusPill tone="neutral">SRT</StatusPill> : null}
            </Field>
          </>
        ) : null}
        {sessions ? (
          <>
            <Field label="Sessions">
              <span className="font-semibold">{occupied ?? sessions.activeSessions ?? "–"}</span>
              <span className="text-muted-foreground">
                {max === null ? "of unlimited" : `of ${max}`}
              </span>
              {full ? <StatusPill tone="warn">full</StatusPill> : null}
            </Field>
            <Field label="Running streams">{sessions.activeSessions ?? "–"}</Field>
            <Field label="Viewers">{sessions.viewers ?? "–"}</Field>
          </>
        ) : null}
        {summary?.networks ? (
          <Field label="Networks">{summary.networks.join(", ") || "none"}</Field>
        ) : null}
      </Fields>
    </SectionCard>
  );
}

function MemoryCard({ memory }: { memory: Record<string, ConfigValue> | null }) {
  if (!memory) return null;
  const counters = Object.entries(memory).filter(([key]) => key !== "allocator");
  return (
    <SectionCard
      testId="engine-memory"
      title="Memory"
      action={
        typeof memory.allocator === "string" ? (
          <StatusPill tone="neutral">{memory.allocator}</StatusPill>
        ) : null
      }
    >
      {counters.length === 0 ? (
        <Notice>This build's allocator reports no counters.</Notice>
      ) : (
        <Fields>
          {counters.map(([key, value]) => (
            <Field key={key} label={humanizeKey(key)}>
              {typeof value === "number" ? formatBytes(value) : "–"}
            </Field>
          ))}
        </Fields>
      )}
    </SectionCard>
  );
}

/** Feature flags as a compact on/off list, enabled ones first. */
function FeaturesCard({ features }: { features: Record<string, boolean> | null }) {
  if (!features) return null;
  const entries = Object.entries(features).sort(([, a], [, b]) => Number(b) - Number(a));
  const on = entries.filter(([, value]) => value).length;
  return (
    <SectionCard
      testId="engine-features"
      title="Features"
      action={
        <StatusPill tone="neutral">
          {on} of {entries.length} on
        </StatusPill>
      }
    >
      <ul className="grid min-w-0 grid-cols-1 gap-x-6 @xs:grid-cols-2 @2xl:grid-cols-3">
        {entries.map(([key, value]) => (
          <li
            key={key}
            data-feature={key}
            data-on={value}
            className="flex min-w-0 items-center justify-between gap-3 border-b border-border/60 py-1"
          >
            <span
              className={cn(
                "min-w-0 text-sm [overflow-wrap:anywhere]",
                !value && "text-muted-foreground",
              )}
            >
              {key.replace(/[._]/g, " ")}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs">
              <span
                aria-hidden
                className={cn(
                  "size-1.5 rounded-full",
                  value ? "bg-success" : "border border-muted-foreground",
                )}
              />
              <span className={value ? "text-success" : "text-muted-foreground"}>
                {value ? "on" : "off"}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

/**
 * Direct video is set per engine in the dashboard's config file, and only works when the engine
 * also allows the dashboard's origin. Shown for engines with `direct_video`; warns when the engine
 * reports no allowed origin, or does not report the setting at all (an older engine).
 */
function DirectVideoCard({ count, publicUrl }: { count: number | null; publicUrl: string | null }) {
  const origin = window.location.origin;
  // An https dashboard never loads an http engine directly: the player uses the proxy instead.
  const mixed = publicUrl !== null && isMixedContent(window.location.protocol, publicUrl);
  return (
    <SectionCard
      testId="engine-direct-video"
      title="Direct video"
      action={
        mixed ? (
          <StatusPill tone="warn">plays through the dashboard</StatusPill>
        ) : count !== null && count > 0 ? (
          <StatusPill tone="ok">
            engine allows {count === 1 ? "1 origin" : `${count} origins`}
          </StatusPill>
        ) : (
          <StatusPill tone="warn">not set on the engine</StatusPill>
        )
      }
    >
      {mixed ? (
        <Notice tone="warn">
          This page is on https and the engine's public URL is on http, which browsers block, so its
          video plays through the dashboard. Put the engine behind https to use direct video.
        </Notice>
      ) : count !== null && count > 0 ? (
        <Notice>
          The browser loads this engine's video from its public URL. The engine's
          OUTPACE_MEDIA_CORS_ORIGINS must include{" "}
          <span className="break-all font-mono">{origin}</span>.
        </Notice>
      ) : (
        <Notice tone="warn">
          Direct video is on in the dashboard config, but{" "}
          {count === null
            ? "this engine does not report media CORS, so it may predate it."
            : "the engine allows no origin."}{" "}
          Set OUTPACE_MEDIA_CORS_ORIGINS=<span className="break-all font-mono">{origin}</span> on
          the engine, or playback will offer to go through the dashboard instead.
        </Notice>
      )}
    </SectionCard>
  );
}

function EngineDetails({ engineId }: { engineId: string }) {
  const engines = useEngines();
  const summary = useEngineSummary(engineId);
  const engine = engines.data?.engines.find((item) => item.id === engineId);
  const fallbackVersion = engine?.version ?? null;
  const unsupported =
    summary.isError && (summary.error as EngineRequestError).kind === "unsupported";
  const directVideo =
    engine?.directVideo === true && (summary.isSuccess || unsupported) ? (
      <DirectVideoCard
        count={summary.data?.mediaCorsOriginCount ?? null}
        publicUrl={engine.publicUrl}
      />
    ) : null;

  return (
    // Two columns on wide screens: identity on the left, memory and features stacked on the right.
    <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-4">
        <OverviewCard
          engineId={engineId}
          summary={summary.data ?? null}
          fallbackVersion={fallbackVersion}
        />
        {directVideo}
      </div>
      {summary.isPending ? (
        <SectionCard title="Engine summary">
          <Notice>Loading engine summary…</Notice>
        </SectionCard>
      ) : summary.isError ? (
        <SectionCard title="Engine summary">
          {unsupported ? (
            <Notice>
              This engine version does not report a summary (GET /engine arrived after 1.5.1).
              Version and health come from the dashboard's own checks.
            </Notice>
          ) : (
            <RequestError error={summary.error} />
          )}
        </SectionCard>
      ) : null}
      {summary.isPending || summary.isError ? null : (
        <>
          <div className="flex min-w-0 flex-col gap-4">
            <MemoryCard memory={summary.data.memory} />
            <FeaturesCard features={summary.data.features} />
          </div>
          <p className="min-w-0 text-xs text-muted-foreground lg:col-span-2">
            The engine's configuration is under{" "}
            <Link to="/settings" className="text-primary underline-offset-2 hover:underline">
              Settings
            </Link>
            .
          </p>
        </>
      )}
    </div>
  );
}

export function EngineView() {
  return <EngineGroups>{(engineId) => <EngineDetails engineId={engineId} />}</EngineGroups>;
}

/** The /engine route's page; loaded on demand by the router. */
export function EnginePage() {
  return (
    <OpsPage path="/engine">
      <EngineView />
    </OpsPage>
  );
}
