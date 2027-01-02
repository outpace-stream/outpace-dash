/** Network and peer sections of the Engine page: policy, listeners, inbound, port mapping, DHT. */
import { CountryFlag, CountryProvider, GeoAttribution } from "@/components/CountryFlag";
import { Fact, Facts } from "@/components/layout/Facts";
import { Notice } from "@/components/layout/Notice";
import { Section, SectionText } from "@/components/layout/Page";
import type { Tone } from "@/components/layout/Status";
import { Status } from "@/components/layout/Status";
import {
  type DhtState,
  type EngineSummary,
  type InboundState,
  type PortMappingState,
  useNetworkPolicy,
  useNetworks,
} from "./api";
import { Address, flagText, RelativeTime, RequestError } from "./components";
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

export function PolicySection({ engineId }: { engineId: string }) {
  const policy = useNetworkPolicy(engineId);
  const networks = useNetworks(engineId);
  const data = policy.data;
  return (
    <Section testId="policy-section" title="Network policy">
      {policy.isPending ? (
        <SectionText>Loading policy…</SectionText>
      ) : policy.isError ? (
        <div className="pt-3">
          <RequestError error={policy.error} />
        </div>
      ) : (
        <Facts>
          <Fact label="Peer mode">{data?.mode ?? "–"}</Fact>
          <Fact label="Allowlisted peers">
            {data?.mode === "private" ? (data.allowedPeerCount ?? "–") : "not used"}
          </Fact>
          <Fact label="Provider networks">
            {networks.isError ? (
              <span className="text-muted-foreground">unavailable</span>
            ) : (
              (networks.data?.join(", ") ?? "–")
            )}
          </Fact>
          {data?.proxy ? (
            <>
              <Fact label="Outbound proxy">{data.proxy.mode ?? "unknown"}</Fact>
              <Fact label="Current path">{data.proxy.path ?? "–"}</Fact>
              <Fact label="UDP trackers">{flagText(data.proxy.udpTrackers)}</Fact>
              <Fact label="DHT allowed">{flagText(data.proxy.dht, "yes", "no")}</Fact>
              <Fact label="Inbound advertised">
                {flagText(data.proxy.inboundAdvertised, "yes", "no")}
              </Fact>
            </>
          ) : (
            <Fact label="Outbound proxy">
              <span className="text-muted-foreground">not reported</span>
            </Fact>
          )}
        </Facts>
      )}
    </Section>
  );
}

export function ListenSection({ summary }: { summary: EngineSummary | null }) {
  const listen = summary?.listen ?? null;
  return (
    <Section testId="listen-section" title="Listen addresses">
      {listen ? (
        <Facts>
          {Object.entries(listen).map(([role, address]) => (
            <Fact key={role} label={humanizeKey(role)}>
              <Address value={address} label={`${role} address`} />
            </Fact>
          ))}
        </Facts>
      ) : (
        <SectionText>{NOT_REPORTED}</SectionText>
      )}
    </Section>
  );
}

export function InboundSection({
  inbound,
  feature,
}: {
  inbound: InboundState | null;
  feature: boolean | null;
}) {
  if (!inbound) {
    return (
      <Section testId="inbound-section" title="Inbound peers">
        <SectionText>{NOT_REPORTED}</SectionText>
      </Section>
    );
  }
  if (!inbound.enabled || feature === false) {
    return (
      <Section
        testId="inbound-section"
        title="Inbound peers"
        actions={<Status tone="neutral">off</Status>}
      >
        <SectionText>
          Inbound serving is off on this engine (OUTPACE_ENABLE_INBOUND=0, an outbound proxy in on
          mode, or private peer mode). The engine downloads only.
        </SectionText>
      </Section>
    );
  }
  const observed =
    inbound.observedTotal !== null && inbound.observedTotal > 0
      ? `${inbound.observedAgreeing ?? 0} of ${inbound.observedTotal} agree`
      : null;
  return (
    <CountryProvider addresses={[inbound.observedIp]}>
      <Section
        testId="inbound-section"
        title="Inbound peers"
        actions={
          inbound.reachable === null ? (
            <Status tone="neutral">unknown</Status>
          ) : (
            <Status tone={inbound.reachable ? "ok" : "warn"}>
              {inbound.reachable ? "reachable" : "not yet reached"}
            </Status>
          )
        }
      >
        <Facts>
          <Fact label="Listener">
            <Address value={inbound.bound} label="listener address" />
          </Fact>
          <Fact label="Accepting">{flagText(inbound.accepting, "yes", "no")}</Fact>
          <Fact label="Advertised">{flagText(inbound.advertised, "yes", "no")}</Fact>
          <Fact label="Accepted since start">{inbound.acceptedTotal ?? "–"}</Fact>
          <Fact label="Observed public IP">
            <span className="inline-flex min-w-0 max-w-full items-center gap-1.5">
              <CountryFlag address={inbound.observedIp} />
              <Address value={inbound.observedIp} label="observed public IP" />
            </span>
          </Fact>
          <Fact label="Observations">{observed ?? "none yet"}</Fact>
          <Fact label="Cross-check">
            {inbound.crossCheck ? (
              <Status
                tone={CROSS_CHECK_TONE[inbound.crossCheck] ?? "neutral"}
                title={
                  inbound.crossCheck === "mismatch"
                    ? "Observed IP differs from the mapped external IP: likely double NAT or CGNAT"
                    : undefined
                }
              >
                {inbound.crossCheck}
              </Status>
            ) : (
              "–"
            )}
          </Fact>
        </Facts>
        {inbound.crossCheck === "mismatch" ? (
          <div className="pt-3">
            <Notice tone="warn">
              The public IP peers see differs from the mapped external IP. This usually means double
              NAT or carrier-grade NAT, so peers cannot dial in.
            </Notice>
          </div>
        ) : null}
        <p className="pt-1 text-xs text-muted-foreground empty:hidden">
          <GeoAttribution />
        </p>
      </Section>
    </CountryProvider>
  );
}

export function PortMappingSection({
  mapping,
  feature,
}: {
  mapping: PortMappingState | null;
  feature: boolean | null;
}) {
  if (!mapping) {
    return (
      <Section testId="port-mapping-section" title="Port mapping">
        <SectionText>{NOT_REPORTED}</SectionText>
      </Section>
    );
  }
  const state = mapping.state ?? "unknown";
  const status = <Status tone={PORT_MAPPING_TONE[state] ?? "neutral"}>{state}</Status>;
  if (!mapping.enabled || feature === false) {
    return (
      <Section testId="port-mapping-section" title="Port mapping" actions={status}>
        <SectionText>
          UPnP and NAT-PMP port mapping is off on this engine (OUTPACE_ENABLE_PORT_MAPPING, the none
          backend, inbound serving off, or private peer mode).
        </SectionText>
      </Section>
    );
  }
  const external =
    mapping.externalIp && mapping.externalPort !== null
      ? `${mapping.externalIp.includes(":") ? `[${mapping.externalIp}]` : mapping.externalIp}:${mapping.externalPort}`
      : null;
  return (
    <Section testId="port-mapping-section" title="Port mapping" actions={status}>
      <Facts>
        <Fact label="Backend">{mapping.backend ?? "–"}</Fact>
        <Fact label="Protocol">{mapping.protocol ?? "–"}</Fact>
        <Fact label="External address">
          {external ? (
            <Address value={external} label="external address" />
          ) : mapping.externalPort !== null ? (
            <span>port {mapping.externalPort} (IP not reported)</span>
          ) : (
            <span className="text-muted-foreground">none</span>
          )}
        </Fact>
        <Fact label="Lease">
          {/* UPnP grants a lease of 0 seconds for a mapping that does not expire. */}
          {mapping.leaseSeconds === 0 ? "indefinite" : formatDuration(mapping.leaseSeconds)}
        </Fact>
        <Fact label="Last refresh">
          <RelativeTime unix={mapping.lastRefreshUnix} />
        </Fact>
        <Fact label="Expires">
          <RelativeTime unix={mapping.expiresUnix} />
        </Fact>
        <Fact label="Last error">
          {mapping.lastError ? (
            state === "mapped" ? (
              <span className="text-muted-foreground" title="Kept after a later success">
                {mapping.lastError} (earlier)
              </span>
            ) : (
              <span className="text-destructive [overflow-wrap:anywhere]">{mapping.lastError}</span>
            )
          ) : (
            <span className="text-muted-foreground">none</span>
          )}
        </Fact>
      </Facts>
    </Section>
  );
}

export function DhtSection({ dht }: { dht: DhtState | null }) {
  if (!dht) {
    return (
      <Section testId="dht-section" title="DHT">
        <SectionText>{NOT_REPORTED}</SectionText>
      </Section>
    );
  }
  if (!dht.enabled) {
    return (
      <Section testId="dht-section" title="DHT" actions={<Status tone="neutral">off</Status>}>
        <SectionText>
          {dht.disabledReason === "proxy"
            ? "The DHT is off while an outbound proxy carries traffic (the proxy has no UDP path)."
            : dht.disabledReason === "private"
              ? "The DHT is off in private peer mode."
              : "The DHT is off on this engine."}
        </SectionText>
      </Section>
    );
  }
  const bootstrap = dht.bootstrap ?? "unknown";
  return (
    <Section
      testId="dht-section"
      title="DHT"
      actions={<Status tone={BOOTSTRAP_TONE[bootstrap] ?? "neutral"}>bootstrap {bootstrap}</Status>}
    >
      <Facts>
        <Fact label="Cached nodes">{dht.cachedNodes ?? "–"}</Fact>
        <Fact label="Lookups started">{dht.lookupsStarted ?? "–"}</Fact>
        <Fact label="Lookups in flight">{dht.lookupsInFlight ?? "–"}</Fact>
        <Fact label="Last reply">
          <RelativeTime unix={dht.lastResponseUnix} />
        </Fact>
        <Fact label="Last useful reply">
          <RelativeTime unix={dht.lastSuccessUnix} />
        </Fact>
      </Facts>
      {bootstrap === "unanswered" || bootstrap === "unresolved" ? (
        <div className="pt-3">
          <Notice tone="warn">
            The bootstrap routers{" "}
            {bootstrap === "unresolved" ? "did not resolve" : "did not answer"}. UDP or DNS is
            probably blocked, often by a VPN.
          </Notice>
        </div>
      ) : null}
    </Section>
  );
}
