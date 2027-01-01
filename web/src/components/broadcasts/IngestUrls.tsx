import type { ReactNode } from "react";

import { CopyValue } from "@/components/broadcasts/parts";
import {
  type BroadcastEngineInfo,
  curlPutCommand,
  httpIngestUrl,
  ingestEndpoint,
  isLoopbackListen,
  RTMP_DEFAULT_LISTEN,
  rtmpServerUrl,
  rtmpUrl,
  srtUrl,
} from "@/lib/broadcasts";
import type { Engine } from "@/lib/engines";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

function Note({ children, tone = "muted" }: { children: ReactNode; tone?: "muted" | "warn" }) {
  return (
    <p className={tone === "warn" ? "text-xs text-warning" : "text-xs text-muted-foreground"}>
      {children}
    </p>
  );
}

function Labelled({
  label,
  value,
  copyLabel,
}: {
  label: string;
  value: string;
  copyLabel: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <CopyValue value={value} label={copyLabel} />
    </div>
  );
}

/**
 * Where publishers send media for one broadcast name (or the `<name>` pattern). Hosts come from
 * the address the viewer picked, ports from its listen addresses in `GET /engine`.
 */
export function IngestUrls({
  name,
  engine,
  info,
}: {
  name: string;
  engine: Pick<Engine, "publicUrl">;
  /** `GET /engine`, null for an engine that doesn't report its listeners, undefined while loading. */
  info: BroadcastEngineInfo | null | undefined;
}) {
  if (info === undefined) {
    return <p className="text-sm text-muted-foreground">Loading listen addresses…</p>;
  }
  const known = info !== null;
  const rtmpListen = known ? info.listen.rtmp : RTMP_DEFAULT_LISTEN;
  const rtmp = rtmpListen ? ingestEndpoint(rtmpListen, engine.publicUrl) : null;
  const srtListen = known ? info.listen.srt : null;
  const srt = srtListen ? ingestEndpoint(srtListen, engine.publicUrl) : null;
  const hostUnknown = rtmp?.hostUnknown || srt?.hostUnknown;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Block title="RTMP">
        {rtmp ? (
          <>
            <Labelled
              label="OBS server"
              value={rtmpServerUrl(rtmp)}
              copyLabel="Copy RTMP server URL"
            />
            <Labelled
              label="Stream key (exactly the name)"
              value={name}
              copyLabel="Copy stream key"
            />
            <Labelled
              label="Full URL (FFmpeg)"
              value={rtmpUrl(rtmp, name)}
              copyLabel="Copy RTMP URL"
            />
            {rtmp.loopbackOnly ? (
              <Note tone="warn">
                RTMP listens on loopback, so only the engine's own machine can publish. Set
                OUTPACE_RTMP_BIND to accept other publishers; it has no authentication, so keep it
                on a trusted network.
              </Note>
            ) : (
              <Note>RTMP has no authentication; expose it only on trusted networks.</Note>
            )}
            {!known ? (
              <Note>This engine doesn't report its listeners; the default address is shown.</Note>
            ) : null}
          </>
        ) : (
          <Note>RTMP ingest is off on this engine.</Note>
        )}
      </Block>

      {srt ? (
        <Block title="SRT (encrypted)">
          <Labelled label="Caller URL" value={srtUrl(srt, name)} copyLabel="Copy SRT URL" />
          <Note>
            Replace &lt;passphrase&gt; with the engine's SRT passphrase. The streamid is the
            broadcast name; the passphrase admits a publisher to any name.
          </Note>
          {srt.loopbackOnly ? (
            <Note tone="warn">
              SRT listens on loopback, so only the engine's machine can publish.
            </Note>
          ) : null}
        </Block>
      ) : null}

      <Block title="HTTP PUT">
        <Labelled
          label="curl"
          value={curlPutCommand(
            httpIngestUrl(engine.publicUrl, known ? info.listen.http : null, name),
          )}
          copyLabel="Copy curl command"
        />
        <Note>Pipe MPEG-TS into it, for example from ffmpeg -f mpegts -.</Note>
        {known && isLoopbackListen(info.listen.http) ? (
          <Note tone="warn">
            The engine's HTTP API listens on loopback, so only its own machine (or a reverse proxy
            in front of it) can PUT. Set OUTPACE_BIND to accept other publishers; it has no
            authentication, so keep it on a trusted network.
          </Note>
        ) : null}
      </Block>

      {hostUnknown ? (
        <Note>
          Pick an address of the engine, or set public_url in the dashboard config, to show its real
          host instead of &lt;engine-host&gt;. Publishers can't go through the dashboard.
        </Note>
      ) : null}
    </div>
  );
}
