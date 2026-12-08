/** Network and peer cards for the Engine page: policy, listeners, inbound, port mapping, DHT. */
import { CountryFlag, CountryProvider, GeoAttribution } from "@/components/CountryFlag";

import {
  type DhtState,
  type EngineSummary,
  type InboundState,
  type PortMappingState,
  useNetworkPolicy,
  useNetworks,
} from "./api";
import {
  Address,
  Field,
  Fields,
  FlagPill,
  Notice,
  RelativeTime,
  RequestError,
  SectionCard,
  StatusPill,
  type Tone,
} from "./components";
import { formatDuration, humanizeKey } from "./format";

const PORT_MAPPING_TONE: Record<string, Tone> = {
  mapped: "ok",
  probing: "info",
  failed: "bad",
  expired: "warn",
  disabled: "neutral",
};

const BOOTSTRAP_TONE: Record<string, Tone> = {
  ok: "ok",
  pending: "info",
  unanswered: "warn",
  unresolved: "bad",
};

const CROSS_CHECK_TONE: Record<string, Tone> = {
  match: "ok",
  mismatch: "warn",
  skipped: "neutral",
};

const NOT_REPORTED = "Not reported by this engine version.";

/** Whether the inbound card shows only a notice (not reported, or off). */
export function inboundIsNotice(inbound: InboundState | null | undefined, feature: boolean | null) {
  return !inbound?.enabled || feature === false;
}

/** Whether the port mapping card shows only a notice (not reported, or off). */
export function portMappingIsNotice(
  mapping: PortMappingState | null | undefined,
  feature: boolean | null,
) {
  return !mapping?.enabled || feature === false;
}

/** Whether the DHT card shows only a notice (not reported, or off). */
export function dhtIsNotice(dht: DhtState | null | undefined) {
  return !dht?.enabled;
}

export function PolicyCard({ engineId, className }: { engineId: string; className?: string }) {
  const policy = useNetworkPolicy(engineId);
  const networks = useNetworks(engineId);
  const data = policy.data;
  return (
    <SectionCard
      testId="policy-card"
      title="Network policy"
      className={className}
      action={
        data?.mode ? (
          <StatusPill tone={data.mode === "private" ? "info" : "ok"}>{data.mode}</StatusPill>
        ) : null
      }
    >
      {policy.isPending ? (
        <Notice>Loading policy…</Notice>
      ) : policy.isError ? (
        <RequestError error={policy.error} />
      ) : (
        <Fields>
          <Field label="Peer mode">{data?.mode ?? "–"}</Field>
          <Field label="Allowlisted peers">
            {data?.mode === "private" ? (data.allowedPeerCount ?? "–") : "not used"}
          </Field>
          <Field label="Provider networks">
            {networks.isError ? (
              <span className="text-muted-foreground">unavailable</span>
            ) : (
              (networks.data ?? []).map((name) => (
                <StatusPill key={name} tone="neutral">
                  {name}
                </StatusPill>
              ))
            )}
          </Field>
          {data?.proxy ? (
            <>
              <Field label="Outbound proxy">
                <StatusPill tone={data.proxy.mode === "off" ? "neutral" : "info"}>
                  {data.proxy.mode ?? "unknown"}
                </StatusPill>
              </Field>
              <Field label="Current path">
                {data.proxy.path ? (
                  <StatusPill tone={data.proxy.path === "proxy" ? "warn" : "ok"}>
                    {data.proxy.path}
                  </StatusPill>
                ) : (
                  "–"
                )}
              </Field>
              <Field label="UDP trackers">
                <FlagPill value={data.proxy.udpTrackers} />
              </Field>
              <Field label="DHT allowed">
                <FlagPill value={data.proxy.dht} on="yes" off="no" />
              </Field>
              <Field label="Inbound advertised">
                <FlagPill value={data.proxy.inboundAdvertised} on="yes" off="no" />
              </Field>
            </>
          ) : (
            <Field label="Outbound proxy">
              <span className="text-muted-foreground">not reported</span>
            </Field>
          )}
        </Fields>
      )}
    </SectionCard>
  );
}

export function ListenCard({
  summary,
  className,
}: {
  summary: EngineSummary | null;
  className?: string;
}) {
  const listen = summary?.listen ?? null;
  return (
    <SectionCard testId="listen-card" title="Listen addresses" className={className}>
      {listen ? (
        <Fields>
          {Object.entries(listen).map(([role, address]) => (
            <Field key={role} label={humanizeKey(role)}>
              <Address value={address} label={`${role} address`} />
            </Field>
          ))}
        </Fields>
      ) : (
        <Notice>{NOT_REPORTED}</Notice>
      )}
    </SectionCard>
  );
}

export function InboundCard({
  inbound,
  feature,
  className,
}: {
  inbound: InboundState | null;
  feature: boolean | null;
  className?: string;
}) {
  if (!inbound) {
    return (
      <SectionCard testId="inbound-card" className={className} title="Inbound peers">
        <Notice>{NOT_REPORTED}</Notice>
      </SectionCard>
    );
  }
  if (!inbound.enabled || feature === false) {
    return (
      <SectionCard
        testId="inbound-card"
        className={className}
        title="Inbound peers"
        action={<StatusPill tone="neutral">off</StatusPill>}
      >
        <Notice>
          Inbound serving is off on this engine (OUTPACE_ENABLE_INBOUND=0, an outbound proxy in on
          mode, or private peer mode). The engine downloads only.
        </Notice>
      </SectionCard>
    );
  }
  const observed =
    inbound.observedTotal !== null && inbound.observedTotal > 0
      ? `${inbound.observedAgreeing ?? 0} of ${inbound.observedTotal} agree`
      : null;
  return (
    <CountryProvider addresses={[inbound.observedIp]}>
      <SectionCard
        testId="inbound-card"
        className={className}
        title="Inbound peers"
        action={
          inbound.reachable === null ? (
            <StatusPill tone="neutral">unknown</StatusPill>
          ) : (
            <StatusPill tone={inbound.reachable ? "ok" : "warn"}>
              {inbound.reachable ? "reachable" : "not yet reached"}
            </StatusPill>
          )
        }
      >
        <Fields>
          <Field label="Listener">
            <Address value={inbound.bound} label="listener address" />
          </Field>
          <Field label="Accepting">
            <FlagPill value={inbound.accepting} on="yes" off="no" />
          </Field>
          <Field label="Advertised">
            <FlagPill value={inbound.advertised} on="yes" off="no" />
          </Field>
          <Field label="Accepted since start">{inbound.acceptedTotal ?? "–"}</Field>
          <Field label="Observed public IP">
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
              <CountryFlag address={inbound.observedIp} />
              <Address value={inbound.observedIp} label="observed public IP" />
            </span>
          </Field>
          <Field label="Observations">{observed ?? "none yet"}</Field>
          <Field label="Cross-check">
            {inbound.crossCheck ? (
              <StatusPill
                tone={CROSS_CHECK_TONE[inbound.crossCheck] ?? "neutral"}
                title={
                  inbound.crossCheck === "mismatch"
                    ? "Observed IP differs from the mapped external IP: likely double NAT or CGNAT"
                    : undefined
                }
              >
                {inbound.crossCheck}
              </StatusPill>
            ) : (
              "–"
            )}
          </Field>
        </Fields>
        {inbound.crossCheck === "mismatch" ? (
          <Notice tone="warn">
            The public IP peers see differs from the mapped external IP. This usually means double
            NAT or carrier-grade NAT, so peers cannot dial in.
          </Notice>
        ) : null}
        <p className="text-xs text-muted-foreground empty:hidden">
          <GeoAttribution />
        </p>
      </SectionCard>
    </CountryProvider>
  );
}

export function PortMappingCard({
  mapping,
  feature,
  className,
}: {
  mapping: PortMappingState | null;
  feature: boolean | null;
  className?: string;
}) {
  if (!mapping) {
    return (
      <SectionCard testId="port-mapping-card" className={className} title="Port mapping">
        <Notice>{NOT_REPORTED}</Notice>
      </SectionCard>
    );
  }
  const state = mapping.state ?? "unknown";
  const pill = <StatusPill tone={PORT_MAPPING_TONE[state] ?? "neutral"}>{state}</StatusPill>;
  if (!mapping.enabled || feature === false) {
    return (
      <SectionCard
        testId="port-mapping-card"
        className={className}
        title="Port mapping"
        action={pill}
      >
        <Notice>
          UPnP and NAT-PMP port mapping is off on this engine (OUTPACE_ENABLE_PORT_MAPPING, the none
          backend, inbound serving off, or private peer mode).
        </Notice>
      </SectionCard>
    );
  }
  const external =
    mapping.externalIp && mapping.externalPort !== null
      ? `${mapping.externalIp.includes(":") ? `[${mapping.externalIp}]` : mapping.externalIp}:${mapping.externalPort}`
      : null;
  return (
    <SectionCard
      testId="port-mapping-card"
      className={className}
      title="Port mapping"
      action={pill}
    >
      <Fields>
        <Field label="Backend">{mapping.backend ?? "–"}</Field>
        <Field label="Protocol">{mapping.protocol ?? "–"}</Field>
        <Field label="External address">
          {external ? (
            <Address value={external} label="external address" />
          ) : mapping.externalPort !== null ? (
            <span>port {mapping.externalPort} (IP not reported)</span>
          ) : (
            <span className="text-muted-foreground">none</span>
          )}
        </Field>
        <Field label="Lease">
          {/* UPnP grants a lease of 0 seconds for a mapping that does not expire. */}
          {mapping.leaseSeconds === 0 ? "indefinite" : formatDuration(mapping.leaseSeconds)}
        </Field>
        <Field label="Last refresh">
          <RelativeTime unix={mapping.lastRefreshUnix} />
        </Field>
        <Field label="Expires">
          <RelativeTime unix={mapping.expiresUnix} />
        </Field>
        <Field label="Last error">
          {mapping.lastError ? (
            state === "mapped" ? (
              <span className="text-muted-foreground" title="Kept after a later success">
                {mapping.lastError} (earlier)
              </span>
            ) : (
              <StatusPill tone="bad">{mapping.lastError}</StatusPill>
            )
          ) : (
            <span className="text-muted-foreground">none</span>
          )}
        </Field>
      </Fields>
    </SectionCard>
  );
}

export function DhtCard({ dht, className }: { dht: DhtState | null; className?: string }) {
  if (!dht) {
    return (
      <SectionCard testId="dht-card" className={className} title="DHT">
        <Notice>{NOT_REPORTED}</Notice>
      </SectionCard>
    );
  }
  if (!dht.enabled) {
    return (
      <SectionCard
        testId="dht-card"
        className={className}
        title="DHT"
        action={<StatusPill tone="neutral">off</StatusPill>}
      >
        <Notice>
          {dht.disabledReason === "proxy"
            ? "The DHT is off while an outbound proxy carries traffic (the proxy has no UDP path)."
            : dht.disabledReason === "private"
              ? "The DHT is off in private peer mode."
              : "The DHT is off on this engine."}
        </Notice>
      </SectionCard>
    );
  }
  const bootstrap = dht.bootstrap ?? "unknown";
  return (
    <SectionCard
      testId="dht-card"
      className={className}
      title="DHT"
      action={
        <StatusPill tone={BOOTSTRAP_TONE[bootstrap] ?? "neutral"}>bootstrap {bootstrap}</StatusPill>
      }
    >
      <Fields>
        <Field label="Cached nodes">{dht.cachedNodes ?? "–"}</Field>
        <Field label="Lookups started">{dht.lookupsStarted ?? "–"}</Field>
        <Field label="Lookups in flight">{dht.lookupsInFlight ?? "–"}</Field>
        <Field label="Last reply">
          <RelativeTime unix={dht.lastResponseUnix} />
        </Field>
        <Field label="Last useful reply">
          <RelativeTime unix={dht.lastSuccessUnix} />
        </Field>
      </Fields>
      {bootstrap === "unanswered" || bootstrap === "unresolved" ? (
        <Notice tone="warn">
          The bootstrap routers {bootstrap === "unresolved" ? "did not resolve" : "did not answer"}.
          UDP or DNS is probably blocked, often by a VPN.
        </Notice>
      ) : null}
    </SectionCard>
  );
}
