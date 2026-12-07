import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useEngines } from "@/lib/engines";
import { isMixedContent } from "@/lib/play/mixed";
import { cn } from "@/lib/utils";

import {
  type ConfigValue,
  type EngineRequestError,
  type EngineSummary,
  featureState,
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
  type Stat,
  StatRow,
  StatusPill,
} from "./components";
import { formatBytes, formatDuration, humanizeKey } from "./format";
import { DhtCard, InboundCard, ListenCard, PolicyCard, PortMappingCard } from "./NetworkCards";
import { OpsPage } from "./OpsPage";

/** The engine card: what is running, on what, and for which networks. */
function IdentityCard({
  summary,
  fallbackVersion,
}: {
  summary: EngineSummary | null;
  fallbackVersion: string | null;
}) {
  const build = summary?.build;
  return (
    <SectionCard testId="engine-overview" title="Engine">
      <Fields>
        <Field label="Version">
          <span className="break-all font-mono text-xs">
            {summary?.version ?? fallbackVersion ?? "–"}
          </span>
        </Field>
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
        {summary?.sessions ? (
          <Field label="Running streams">{summary.sessions.activeSessions ?? "–"}</Field>
        ) : null}
        {summary?.networks ? (
          <Field label="Networks">{summary.networks.join(", ") || "none"}</Field>
        ) : null}
      </Fields>
    </SectionCard>
  );
}

/** Headline numbers: health, uptime, sessions, viewers and peer counts. */
function engineStats(
  health: ReturnType<typeof useEngineHealth>,
  summary: EngineSummary | null,
): Stat[] {
  const sessions = summary?.sessions ?? null;
  const max = sessions?.maxSessions ?? null;
  const occupied = sessions?.occupiedSessions ?? sessions?.activeSessions ?? null;
  const full = max !== null && occupied !== null && occupied >= max;
  const inbound = summary?.network?.inbound ?? null;
  const dht = summary?.network?.dht ?? null;
  const unreachable = health.isError && (health.error as EngineRequestError).kind === "unreachable";
  return [
    health.isPending
      ? { key: "health", label: "Health", value: "checking", tone: "neutral" }
      : health.isError
        ? {
            key: "health",
            label: "Health",
            value: unreachable ? "unreachable" : "unhealthy",
            tone: "bad",
            title: health.error.message,
          }
        : { key: "health", label: "Health", value: "healthy", tone: "ok" },
    { key: "uptime", label: "Uptime", value: formatDuration(summary?.uptimeSeconds ?? null) },
    {
      key: "sessions",
      label: "Sessions",
      value: occupied ?? "–",
      hint: sessions ? (full ? "full" : max === null ? "of unlimited" : `of ${max}`) : undefined,
      tone: full ? "warn" : "neutral",
      title: full ? `All ${max} sessions are in use` : undefined,
    },
    { key: "viewers", label: "Viewers", value: sessions?.viewers ?? "–" },
    {
      key: "inbound",
      label: "Peers accepted",
      value: inbound?.enabled ? (inbound.acceptedTotal ?? "–") : inbound ? "off" : "–",
      hint: inbound?.enabled ? "since start" : undefined,
      title: "Peers that dialled in since the engine started",
    },
    {
      key: "dht",
      label: "DHT nodes",
      value: dht?.enabled ? (dht.cachedNodes ?? "–") : dht ? "off" : "–",
      hint: dht?.enabled ? "cached" : undefined,
    },
  ];
}

function MemoryCard({ memory }: { memory: Record<string, ConfigValue> }) {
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
function FeaturesCard({
  features,
  className,
}: {
  features: Record<string, boolean>;
  className?: string;
}) {
  const entries = Object.entries(features).sort(([, a], [, b]) => Number(b) - Number(a));
  const on = entries.filter(([, value]) => value).length;
  return (
    <SectionCard
      testId="engine-features"
      title="Features"
      className={className}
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

/**
 * How many columns the Features card spans so it closes the grid's last row: one column on
 * tablets, two on laptops and three on wide screens, after `cards` single-column cards.
 */
function featuresSpan(cards: number): string {
  const laptop = cards % 2 === 1 ? "lg:col-span-1" : "lg:col-span-2";
  const wide = ["2xl:col-span-3", "2xl:col-span-2", "2xl:col-span-1"][cards % 3];
  return cn(laptop, wide);
}

function EngineDetails({ engineId }: { engineId: string }) {
  const engines = useEngines();
  const health = useEngineHealth(engineId);
  const summary = useEngineSummary(engineId);
  const engine = engines.data?.engines.find((item) => item.id === engineId);
  const fallbackVersion = engine?.version ?? null;
  const unsupported =
    summary.isError && (summary.error as EngineRequestError).kind === "unsupported";
  const data = summary.data ?? null;

  // Ordered (with DHT's `order` on laptops) so cards of similar height share a row in both
  // the two- and three-column grids.
  const cards: ReactNode[] = [
    <IdentityCard key="engine" summary={data} fallbackVersion={fallbackVersion} />,
  ];
  const policy = <PolicyCard key="policy" engineId={engineId} />;
  if (!summary.isSuccess) cards.push(policy);
  if (summary.isPending) {
    cards.push(
      <SectionCard key="loading" title="Engine summary">
        <Notice>Loading engine summary…</Notice>
      </SectionCard>,
    );
  } else if (summary.isError) {
    cards.push(
      <SectionCard key="error" title="Engine summary">
        {unsupported ? (
          <Notice>
            This engine version does not report a summary (GET /engine arrived after 1.5.1). Version
            and health come from the dashboard's own checks.
          </Notice>
        ) : (
          <RequestError error={summary.error} />
        )}
      </SectionCard>,
    );
  } else {
    cards.push(
      <ListenCard key="listen" summary={data} />,
      <DhtCard
        key="dht"
        dht={data?.network?.dht ?? null}
        // Two columns pair DHT with a short card at the end; three keep it in the first row.
        className="lg:order-1 2xl:order-none"
      />,
      policy,
      <InboundCard
        key="inbound"
        inbound={data?.network?.inbound ?? null}
        feature={featureState(data, "inbound")}
      />,
      <PortMappingCard
        key="port-mapping"
        mapping={data?.network?.portMapping ?? null}
        feature={featureState(data, "port_mapping")}
      />,
    );
    if (data?.memory) cards.push(<MemoryCard key="memory" memory={data.memory} />);
  }
  if (engine?.directVideo === true && (summary.isSuccess || unsupported)) {
    cards.push(
      <DirectVideoCard
        key="direct-video"
        count={data?.mediaCorsOriginCount ?? null}
        publicUrl={engine.publicUrl}
      />,
    );
  }

  return (
    <>
      <StatRow label="Engine status" stats={engineStats(health, data)} />
      {/* One even grid: cards in a row share its height, and Features closes the last row. */}
      <div
        data-engine-grid
        className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3"
      >
        {cards}
        {data?.features ? (
          <FeaturesCard
            features={data.features}
            className={cn(featuresSpan(cards.length), "lg:order-2 2xl:order-none")}
          />
        ) : null}
      </div>
      {summary.isSuccess ? (
        <p className="min-w-0 text-xs text-muted-foreground">
          The engine's configuration is under{" "}
          <Link to="/settings" className="text-primary underline-offset-2 hover:underline">
            Settings
          </Link>
          .
        </p>
      ) : null}
    </>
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
