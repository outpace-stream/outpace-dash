import { Link } from "@tanstack/react-router";

import { Fact, Facts } from "@/components/layout/Facts";
import { Notice } from "@/components/layout/Notice";
import { Page, Section, SectionText } from "@/components/layout/Page";
import { type Stat, StatStrip } from "@/components/layout/StatStrip";
import { Status } from "@/components/layout/Status";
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
import { EngineGroups, RequestError } from "./components";
import { formatBytes, formatDuration, humanizeKey } from "./format";
import {
  DhtSection,
  InboundSection,
  ListenSection,
  PolicySection,
  PortMappingSection,
} from "./NetworkSections";
import { OriginHlsSection } from "./OriginHlsSection";

/** The engine itself: what is running, on what, and for which networks. */
function IdentitySection({
  summary,
  fallbackVersion,
}: {
  summary: EngineSummary | null;
  fallbackVersion: string | null;
}) {
  const build = summary?.build;
  return (
    <Section testId="engine-overview" title="Engine">
      <Facts>
        <Fact label="Version">
          <span className="break-all font-mono text-xs">
            {summary?.version ?? fallbackVersion ?? "–"}
          </span>
        </Fact>
        {build ? (
          <>
            <Fact label="Platform">
              {[build.os, build.arch].filter(Boolean).join(" / ") || "–"}
            </Fact>
            <Fact label="Build">
              {build.debug === true ? <Status tone="warn">debug</Status> : "release"}
              {build.srt_support === true ? ", with SRT" : null}
            </Fact>
          </>
        ) : null}
        {summary?.sessions ? (
          <Fact label="Running streams">{summary.sessions.activeSessions ?? "–"}</Fact>
        ) : null}
        {summary?.networks ? (
          <Fact label="Networks">{summary.networks.join(", ") || "none"}</Fact>
        ) : null}
      </Facts>
    </Section>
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
            // One short word: the tile is narrow, and the error below says the rest.
            value: unreachable ? "offline" : "unhealthy",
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

function MemorySection({ memory }: { memory: Record<string, ConfigValue> }) {
  const counters = Object.entries(memory).filter(([key]) => key !== "allocator");
  return (
    <Section
      testId="engine-memory"
      title="Memory"
      count={typeof memory.allocator === "string" ? memory.allocator : null}
    >
      {counters.length === 0 ? (
        <SectionText>This build's allocator reports no counters.</SectionText>
      ) : (
        <Facts>
          {counters.map(([key, value]) => (
            <Fact key={key} label={humanizeKey(key)}>
              {typeof value === "number" ? formatBytes(value) : "–"}
            </Fact>
          ))}
        </Facts>
      )}
    </Section>
  );
}

/** Feature flags as a compact on/off list, enabled ones first. */
function FeaturesSection({ features }: { features: Record<string, boolean> }) {
  const entries = Object.entries(features).sort(([, a], [, b]) => Number(b) - Number(a));
  const on = entries.filter(([, value]) => value).length;
  return (
    <Section testId="engine-features" title="Features" count={`${on} of ${entries.length} on`}>
      <ul className="grid min-w-0 grid-cols-1 -mt-px gap-x-12 sm:grid-cols-2 xl:grid-cols-3">
        {entries.map(([key, value]) => (
          <li
            key={key}
            data-feature={key}
            data-on={value}
            className={cn(
              "flex min-h-9 min-w-0 items-center justify-between gap-3 border-t text-sm",
              !value && "text-muted-foreground",
            )}
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{key.replace(/[._]/g, " ")}</span>
            <Status tone={value ? "ok" : "neutral"}>{value ? "on" : "off"}</Status>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * Direct video is set per engine in the dashboard's config file, and only works when the engine
 * also allows the dashboard's origin. Shown for engines with `direct_video`; warns when the engine
 * reports no allowed origin, or does not report the setting at all (an older engine).
 */
function DirectVideoSection({
  count,
  publicUrl,
}: {
  count: number | null;
  publicUrl: string | null;
}) {
  const origin = window.location.origin;
  // An https dashboard never loads an http engine directly: the player uses the proxy instead.
  const mixed = publicUrl !== null && isMixedContent(window.location.protocol, publicUrl);
  return (
    <Section
      testId="engine-direct-video"
      title="Direct video"
      actions={
        mixed ? (
          <Status tone="warn">plays through the dashboard</Status>
        ) : count !== null && count > 0 ? (
          <Status tone="ok">engine allows {count === 1 ? "1 origin" : `${count} origins`}</Status>
        ) : (
          <Status tone="warn">not set on the engine</Status>
        )
      }
    >
      <div className="pt-3">
        {mixed ? (
          <Notice tone="warn">
            This page is on https and the engine's public URL is on http, which browsers block, so
            its video plays through the dashboard. Put the engine behind https to use direct video.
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
      </div>
    </Section>
  );
}

/**
 * One grid of panels: panels in a row share its height, and the last one takes the columns its
 * row has left. The order pairs panels with the same number of facts.
 */
const gridClass = cn(
  "grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-2 2xl:grid-cols-3",
  "lg:max-2xl:[&>:last-child:nth-child(odd)]:col-span-2",
  "2xl:[&>:last-child:nth-child(3n+1)]:col-span-3 2xl:[&>:last-child:nth-child(3n+2)]:col-span-2",
);

function EngineDetails({ engineId }: { engineId: string }) {
  const engines = useEngines();
  const health = useEngineHealth(engineId);
  const summary = useEngineSummary(engineId);
  const engine = engines.data?.engines.find((item) => item.id === engineId);
  const fallbackVersion = engine?.version ?? null;
  const errorKind = summary.isError ? (summary.error as EngineRequestError).kind : null;
  const unsupported = errorKind === "unsupported";
  const data = summary.data ?? null;
  const directVideo =
    engine?.directVideo === true && (summary.isSuccess || unsupported) ? (
      <DirectVideoSection count={data?.mediaCorsOriginCount ?? null} publicUrl={engine.publicUrl} />
    ) : null;

  const network = data?.network ?? null;
  const ready = summary.isSuccess;

  // One tree for every state, so the sections shown before the summary arrives stay mounted.
  return (
    <>
      <StatStrip label="Engine status" stats={engineStats(health, data)} />
      {ready ? null : summary.isPending ? (
        <SectionText>Loading engine summary…</SectionText>
      ) : unsupported ? (
        <Notice>
          This engine version does not report a summary (GET /engine arrived after 1.5.1). Version
          and health come from the dashboard's own checks.
        </Notice>
      ) : (
        <RequestError error={summary.error} />
      )}
      <div data-engine-grid className={gridClass}>
        <IdentitySection summary={data} fallbackVersion={fallbackVersion} />
        {ready ? <ListenSection summary={data} /> : null}
        {data?.memory ? <MemorySection memory={data.memory} /> : null}
        {ready ? (
          <>
            <DhtSection dht={network?.dht ?? null} />
            <InboundSection
              inbound={network?.inbound ?? null}
              feature={featureState(data, "inbound")}
            />
            <PortMappingSection
              mapping={network?.portMapping ?? null}
              feature={featureState(data, "port_mapping")}
            />
          </>
        ) : null}
        {/* An unreachable engine fails every request; the summary's error says so once. */}
        {errorKind === "unreachable" ? null : <PolicySection engineId={engineId} />}
        {ready || unsupported ? (
          <OriginHlsSection engineId={engineId} feature={featureState(data, "managed_hls")} />
        ) : null}
        {directVideo}
      </div>
      {data?.features ? <FeaturesSection features={data.features} /> : null}
      {ready ? (
        <p className="min-w-0 text-sm text-muted-foreground">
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
  return (
    <EngineGroups>
      {(engineId) => (
        <div className="flex min-w-0 flex-col gap-5">
          <EngineDetails engineId={engineId} />
        </div>
      )}
    </EngineGroups>
  );
}

/** The /engine route's page; loaded on demand by the router. */
export function EnginePage() {
  return (
    <Page path="/engine">
      <EngineView />
    </Page>
  );
}
