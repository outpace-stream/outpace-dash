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
import {
  DhtCard,
  dhtIsNotice,
  InboundCard,
  inboundIsNotice,
  ListenCard,
  PolicyCard,
  PortMappingCard,
  portMappingIsNotice,
} from "./NetworkCards";
import { OpsPage } from "./OpsPage";

/** The engine card: what is running, on what, and for which networks. */
function IdentityCard({
  summary,
  fallbackVersion,
  className,
}: {
  summary: EngineSummary | null;
  fallbackVersion: string | null;
  className?: string;
}) {
  const build = summary?.build;
  return (
    <SectionCard testId="engine-overview" title="Engine" className={className}>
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

function MemoryCard({
  memory,
  className,
}: {
  memory: Record<string, ConfigValue>;
  className?: string;
}) {
  const counters = Object.entries(memory).filter(([key]) => key !== "allocator");
  return (
    <SectionCard
      testId="engine-memory"
      title="Memory"
      className={className}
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
function DirectVideoCard({
  count,
  publicUrl,
  className,
}: {
  count: number | null;
  publicUrl: string | null;
  className?: string;
}) {
  const origin = window.location.origin;
  // An https dashboard never loads an http engine directly: the player uses the proxy instead.
  const mixed = publicUrl !== null && isMixedContent(window.location.protocol, publicUrl);
  return (
    <SectionCard
      testId="engine-direct-video"
      title="Direct video"
      className={className}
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
 * Classes for the card that closes the grid's last row, after cells taking `laptop` columns in
 * the two-column grid and `wide` columns in the three-column one: it spans what the row has left,
 * or the whole row when the row before it is full.
 */
function closingSpan(laptop: number, wide: number): string {
  return cn(
    laptop % 2 === 1 ? "lg:col-span-1" : "lg:col-span-2",
    ["2xl:col-span-3", "2xl:col-span-2", "2xl:col-span-1"][wide % 3],
  );
}

/**
 * One grid cell. `laptop` and `wide` are the columns it takes in the two- and three-column grids
 * (a pair that is two cells on laptops and one stacked cell on wide screens takes 2 and 1).
 */
interface Cell {
  key: string;
  laptop: number;
  wide: number;
  render: (className?: string) => ReactNode;
}

function cell(key: string, render: (className?: string) => ReactNode): Cell {
  return { key, laptop: 1, wide: 1, render };
}

/** Cards stacked in one grid cell, sharing its height; used for short notice-only cards. */
function Stack({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div data-engine-stack className={cn("flex min-w-0 flex-col gap-4 *:grow", className)}>
      {children}
    </div>
  );
}

function EngineDetails({ engineId }: { engineId: string }) {
  const engines = useEngines();
  const health = useEngineHealth(engineId);
  const summary = useEngineSummary(engineId);
  const engine = engines.data?.engines.find((item) => item.id === engineId);
  const fallbackVersion = engine?.version ?? null;
  const errorKind = summary.isError ? (summary.error as EngineRequestError).kind : null;
  const unsupported = errorKind === "unsupported";
  const data = summary.data ?? null;
  const directVideo = engine?.directVideo === true && (summary.isSuccess || unsupported);

  const identity = (className?: string) => (
    <IdentityCard
      key="engine"
      summary={data}
      fallbackVersion={fallbackVersion}
      className={className}
    />
  );
  const policy = cell("policy", (className) => (
    <PolicyCard key="policy" engineId={engineId} className={className} />
  ));
  const directVideoCell = cell("direct-video", (className) => (
    <DirectVideoCard
      key="direct-video"
      className={className}
      count={data?.mediaCorsOriginCount ?? null}
      publicUrl={engine?.publicUrl ?? null}
    />
  ));

  const cells: Cell[] = [];
  // The card that closes the last row: Features, or the summary's loading or error card.
  let closing: Cell | null = null;
  if (!summary.isSuccess) {
    cells.push(cell("engine", identity));
    // An unreachable engine fails every request; the summary card says so once for both.
    if (errorKind !== "unreachable") cells.push(policy);
    if (directVideo) cells.push(directVideoCell);
    closing = cell(summary.isPending ? "loading" : "error", (className) => (
      <SectionCard key="summary" title="Engine summary" className={className}>
        {summary.isPending ? (
          <Notice>Loading engine summary…</Notice>
        ) : unsupported ? (
          <Notice>
            This engine version does not report a summary (GET /engine arrived after 1.5.1). Version
            and health come from the dashboard's own checks.
          </Notice>
        ) : (
          <RequestError error={summary.error} />
        )}
      </SectionCard>
    ));
  } else {
    const network = data?.network ?? null;
    const inboundFeature = featureState(data, "inbound");
    const mappingFeature = featureState(data, "port_mapping");
    const inbound = (className?: string) => (
      <InboundCard
        key="inbound"
        inbound={network?.inbound ?? null}
        feature={inboundFeature}
        className={className}
      />
    );
    const portMapping = (className?: string) => (
      <PortMappingCard
        key="port-mapping"
        mapping={network?.portMapping ?? null}
        feature={mappingFeature}
        className={className}
      />
    );
    const dht = (className?: string) => (
      <DhtCard key="dht" dht={network?.dht ?? null} className={className} />
    );
    const listen = (className?: string) => (
      <ListenCard key="listen" summary={data} className={className} />
    );
    // Cards that only hold a notice (not reported, or off) are short; they stack together.
    const notices = [
      { key: "inbound", render: inbound, short: inboundIsNotice(network?.inbound, inboundFeature) },
      {
        key: "port-mapping",
        render: portMapping,
        short: portMappingIsNotice(network?.portMapping, mappingFeature),
      },
      { key: "dht", render: dht, short: dhtIsNotice(network?.dht) },
    ];
    const short = notices.filter((item) => item.short);
    const memory = data?.memory
      ? cell("memory", (className) => (
          <MemoryCard key="memory" memory={data.memory ?? {}} className={className} />
        ))
      : null;

    if (short.length < 2) {
      // Ordered (with DHT's `order` on laptops) so cards of similar height share a row in both
      // the two- and three-column grids: two columns pair DHT with a short card at the end.
      cells.push(
        cell("engine", identity),
        cell("listen", listen),
        cell("dht", (className) =>
          dht(cn(className, data?.features && "lg:order-1 2xl:order-none")),
        ),
        policy,
        cell("inbound", inbound),
        cell("port-mapping", portMapping),
      );
    } else {
      if (short.length === 3) {
        // Policy is tall and the notices short: on wide screens the engine and listen cards
        // stack beside them; on laptops they share the first row.
        cells.push({
          key: "engine-listen",
          laptop: 2,
          wide: 1,
          render: () => (
            <Stack key="engine-listen" className="contents 2xl:flex">
              {identity()}
              {listen()}
            </Stack>
          ),
        });
      } else {
        cells.push(cell("engine", identity), cell("listen", listen));
      }
      cells.push(
        policy,
        cell("notices", (className) => (
          <Stack key="notices" className={className}>
            {short.map((item) => item.render())}
          </Stack>
        )),
      );
      for (const item of notices) if (!item.short) cells.push(cell(item.key, item.render));
    }
    if (memory) cells.push(memory);
    if (directVideo) cells.push(directVideoCell);
    if (data?.features) {
      const features = data.features;
      closing = cell("features", (className) => (
        <FeaturesCard
          key="features"
          features={features}
          className={cn(className, "lg:order-2 2xl:order-none")}
        />
      ));
    }
  }
  if (!closing) closing = cells.pop() ?? null;
  const laptop = cells.reduce((sum, item) => sum + item.laptop, 0);
  const wide = cells.reduce((sum, item) => sum + item.wide, 0);

  return (
    <>
      <StatRow label="Engine status" stats={engineStats(health, data)} />
      {/* One even grid: cards in a row share its height, and the closing card ends the last row.
          On laptops and up, titles are as tall as a status pill and field rows as tall as one
          holding a copy button, so headers and rows line up across cards. */}
      <div
        data-engine-grid
        className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2 lg:[&_[data-field]]:min-h-8 lg:[&_[data-slot=card-title]]:min-h-6 2xl:grid-cols-3"
      >
        {cells.map((item) => item.render())}
        {closing?.render(closingSpan(laptop, wide))}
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
