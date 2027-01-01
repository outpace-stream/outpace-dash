import { type FormEvent, type ReactNode, useId, useState } from "react";
import { TvbusOff } from "@/components/play/TvbusOff";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { AddressSelect } from "@/features/cast/AddressSelect";
import {
  ConfirmButton,
  EngineGroups,
  Notice,
  RequestError,
  SectionCard,
  StatusPill,
} from "@/features/ops/components";
import { OpsPage } from "@/features/ops/OpsPage";
import { useEngines } from "@/lib/engines";
import { describeKind, isBareHex, parseSelector } from "@/lib/play/selector";
import { useTvbusOff } from "@/lib/play/tvbus";

import {
  type CastTarget,
  playFailure,
  transportLabel,
  transportTone,
  useCastPlay,
  useCastStatus,
  useCastStop,
} from "./api";
import {
  CastOffNotice,
  CastUnsupportedNotice,
  Discovered,
  RefreshTargets,
  targetDetail,
  useCastGate,
} from "./parts";

/** Transport states in which a renderer has something to stop. */
const ACTIVE_STATES = new Set(["PLAYING", "TRANSITIONING", "PAUSED_PLAYBACK"]);

function TargetItem({ engineId, target }: { engineId: string; target: CastTarget }) {
  const status = useCastStatus(engineId, target.id);
  const stop = useCastStop(engineId);
  const cast = status.data?.cast ?? null;
  const state = status.data?.transportState ?? null;
  // Stop is offered whenever the engine may have something to stop, including when the status is
  // unknown (still loading or failing): the confirm step guards a stray click.
  const stoppable =
    !status.isSuccess || cast !== null || (state !== null && ACTIVE_STATES.has(state));
  const detail = targetDetail(target);

  return (
    <li
      data-cast-target={target.id}
      className="flex min-w-0 flex-col gap-2 rounded-lg border bg-background/40 p-3"
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{target.name}</p>
          {detail ? <p className="break-all text-xs text-muted-foreground">{detail}</p> : null}
        </div>
        {status.data ? (
          <StatusPill tone={transportTone(state)} title={status.data.transportStatus ?? undefined}>
            {transportLabel(state)}
          </StatusPill>
        ) : null}
      </div>
      {status.isPending ? (
        <p className="text-xs text-muted-foreground">Reading status…</p>
      ) : status.isError ? (
        <RequestError error={status.error} />
      ) : cast ? (
        <p className="min-w-0 break-all text-xs">
          <span className="text-muted-foreground">Casting </span>
          <code className="font-mono">
            {cast.network}/{cast.id}
          </code>
          <span className="text-muted-foreground">
            {status.data.fetching
              ? `, fetching (${cast.streamConnections ?? 1} ${cast.streamConnections === 1 ? "connection" : "connections"})`
              : ", not fetching the stream"}
          </span>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Not casting from this engine.</p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ConfirmButton
          label="Stop"
          confirmLabel={`Stop whatever ${target.name} is playing`}
          disabled={!stoppable}
          pending={stop.isPending}
          onConfirm={() => stop.mutate(target.id)}
        />
        {stop.isError ? (
          <span role="alert" className="min-w-0 break-words text-xs text-destructive">
            Stop failed: {stop.error.message}
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** Casts a pasted id to one of the engine's renderers. */
function CastForm({ engineId, targets }: { engineId: string; targets: CastTarget[] }) {
  const inputId = useId();
  const selectId = useId();
  const [text, setText] = useState("");
  const [asInfohash, setAsInfohash] = useState(false);
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const play = useCastPlay(engineId);
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const bare = isBareHex(text);
  const parsed = parseSelector(text, { asInfohash: bare && asInfohash });
  const chosen = targets.find((item) => item.id === targetId) ?? targets[0] ?? null;
  const tvbusOff = useTvbusOff(engineId, parsed.ok ? parsed.network : null);
  const engineName =
    useEngines().data?.engines.find((item) => item.id === engineId)?.name ?? engineId;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!parsed.ok || !chosen || tvbusOff) return;
    play.mutate({
      targetId: chosen.id,
      network: parsed.network,
      id: parsed.selector,
      baseUrl,
    });
  };

  return (
    <form
      onSubmit={submit}
      aria-label="Cast a stream"
      className="flex min-w-0 flex-col gap-2 border-t pt-3"
    >
      <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)_auto] sm:items-end">
        <label
          htmlFor={inputId}
          className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground"
        >
          Stream
          <input
            id={inputId}
            value={text}
            onChange={(event) => setText(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Content id, acestream:// or tvbus:// link, magnet or infohash"
            className="h-9 w-full min-w-0 rounded-md border bg-background px-3 font-mono text-sm text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
          />
        </label>
        <label
          htmlFor={selectId}
          className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground"
        >
          Renderer
          <NativeSelect
            id={selectId}
            value={chosen?.id ?? ""}
            onChange={(event) => setTargetId(event.target.value)}
            className="w-full"
          >
            {targets.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </NativeSelect>
        </label>
        <Button
          type="submit"
          size="sm"
          className="h-9"
          disabled={!parsed.ok || !chosen || tvbusOff || play.isPending}
        >
          {play.isPending ? "Casting…" : "Cast"}
        </Button>
      </div>
      <AddressSelect
        engineId={engineId}
        value={baseUrl}
        onChange={setBaseUrl}
        disabled={play.isPending}
      />
      {bare ? (
        <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={asInfohash}
            onChange={(event) => setAsInfohash(event.target.checked)}
            className="mt-0.5"
          />
          <span>
            Treat as an infohash. A bare id is a content id; infohashes can also be written
            ih:&lt;hash&gt;.
          </span>
        </label>
      ) : null}
      {text.trim() && !parsed.ok ? (
        <p className="text-xs text-destructive">{parsed.message}</p>
      ) : null}
      {parsed.ok && parsed.kind === "tvbus" && !tvbusOff ? (
        <p className="text-xs text-muted-foreground">{describeKind(parsed.kind)}</p>
      ) : null}
      {tvbusOff ? (
        <Notice tone="warn" role="status">
          <TvbusOff engine={{ id: engineId, name: engineName }} />
        </Notice>
      ) : null}
      {play.isSuccess ? (
        <Notice role="status">
          Casting{" "}
          <code className="break-all font-mono">
            {play.data.network}/{play.data.id}
          </code>{" "}
          to {targets.find((item) => item.id === play.data.target)?.name ?? play.data.target}.
        </Notice>
      ) : play.isError ? (
        <Notice tone="bad" role="alert">
          Cast failed: {playFailure(play.error)}
        </Notice>
      ) : null}
    </form>
  );
}

function EngineCast({ engineId }: { engineId: string }) {
  const gate = useCastGate(engineId);
  const data = gate.targets.data;
  const available = !gate.off && !gate.unsupported && !gate.loading;

  let body: ReactNode;
  if (gate.off) {
    body = <CastOffNotice />;
  } else if (gate.loading) {
    body = <Notice>Loading renderers…</Notice>;
  } else if (gate.unsupported) {
    body = <CastUnsupportedNotice />;
  } else if (gate.targets.isError) {
    body = (
      <Notice tone="bad" role="alert">
        {gate.targets.error.message}
      </Notice>
    );
  } else if (!data || data.targets.length === 0) {
    body = (
      <Notice>
        No renderers found. Renderers must be on the engine's local network and offer AVTransport
        (DLNA/UPnP); Refresh searches again.
      </Notice>
    );
  } else {
    body = (
      <>
        <ul className="flex min-w-0 flex-col gap-2" aria-label="Renderers">
          {data.targets.map((target) => (
            <TargetItem key={target.id} engineId={engineId} target={target} />
          ))}
        </ul>
        <CastForm engineId={engineId} targets={data.targets} />
      </>
    );
  }

  return (
    <SectionCard
      testId="cast-card"
      title={
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span>Renderers</span>
          {data && available ? <Discovered data={data} /> : null}
        </span>
      }
      action={available ? <RefreshTargets engineId={engineId} /> : null}
    >
      {body}
    </SectionCard>
  );
}

export function CastView() {
  return <EngineGroups>{(engineId) => <EngineCast engineId={engineId} />}</EngineGroups>;
}

/** The /cast route's page; loaded on demand by the router. */
export function CastPage() {
  return (
    <OpsPage path="/cast">
      <CastView />
    </OpsPage>
  );
}
