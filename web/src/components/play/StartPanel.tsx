import { Check, CircleX, LoaderCircle, MonitorPlay, RotateCcw } from "lucide-react";
import { useEffect } from "react";

import { TvbusOff } from "@/components/play/TvbusOff";
import { PlaybackFallback } from "@/components/player/PlaybackFallback";
import { Button } from "@/components/ui/button";
import type { Engine } from "@/lib/engines";
import {
  endedReasonText,
  type Phase,
  type StartOutcome,
  useEngineFeatures,
  usePlayStatus,
} from "@/lib/play/api";
import { useTvbusOff } from "@/lib/play/tvbus";
import { cn } from "@/lib/utils";

const STEPS: { phase: Phase; label: string }[] = [
  { phase: "resolving", label: "Resolving" },
  { phase: "connecting", label: "Connecting" },
  { phase: "buffering", label: "Buffering" },
  { phase: "playing", label: "Ready" },
];

/** Start phases as steps: done, current and still to come. */
function PhaseSteps({ phase }: { phase: Phase | null }) {
  const current = STEPS.findIndex((step) => step.phase === phase);
  return (
    <ol
      aria-label="Start progress"
      className="grid grid-cols-2 gap-x-2 gap-y-3 text-xs sm:grid-cols-4"
    >
      {STEPS.map((step, index) => {
        const done = current > index || phase === "playing";
        const active = current === index && phase !== "playing";
        return (
          <li
            key={step.phase}
            aria-current={active ? "step" : undefined}
            className={cn(
              "flex min-w-0 flex-col border-t-2 pt-1.5",
              done && "border-success/50 text-success",
              active && "border-primary text-foreground",
              !done && !active && "text-muted-foreground",
            )}
          >
            <span className="flex items-center gap-1">
              {done ? (
                <Check aria-hidden className="size-3.5" />
              ) : active ? (
                <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
              ) : (
                <span aria-hidden className="size-3.5 rounded-full border" />
              )}
              <span className="truncate">{step.label}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Result of starting a stream with no viewer (`POST /streams/{network}/{id}`) and its phase,
 * polled from the status route. The engine keeps a started stream for about 60 seconds after the
 * latest start; Start again extends that.
 *
 * An external HLS origin answers the start with 409 `origin_hls` whatever the engine's managed
 * HLS setting. With managed HLS on, the engine relays the origin on its own HLS route, so Play
 * stays available; with it off, the panel offers the engine URL instead.
 */
export function StartPanel({
  engine,
  network,
  selector,
  outcome,
  pending,
  onPlay,
  onStartAgain,
}: {
  engine: Engine;
  network: string;
  selector: string;
  outcome: StartOutcome | null;
  pending: boolean;
  onPlay: () => void;
  onStartAgain: () => void;
}) {
  const started = outcome?.kind === "started";
  const status = usePlayStatus(engine.id, network, selector, { enabled: started });
  const origin = outcome?.kind === "origin_hls";
  const features = useEngineFeatures(origin ? engine.id : null);
  const managedHls = features.data?.managedHls === true;
  // An engine with TVBus off answers a TVBus start with a plain "not found".
  const tvbusOff = useTvbusOff(engine.id, outcome?.kind === "error" ? network : null);
  const { refetch } = status;
  // Each new start answer (Start again included) refreshes the polled status.
  useEffect(() => {
    if (outcome?.kind === "started") void refetch();
  }, [outcome, refetch]);
  const data = status.data ?? (started ? outcome.status : null);
  const phase = data?.phase ?? (started ? "resolving" : null);

  return (
    <section
      aria-label="Start"
      data-testid="start-panel"
      className="flex min-w-0 max-w-4xl flex-col gap-3"
    >
      <div className="flex min-w-0 items-start justify-between gap-2 border-b pb-2">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold">Warm start on {engine.name}</h2>
          <p className="truncate font-mono text-xs text-muted-foreground" title={selector}>
            {data?.title ?? selector}
          </p>
        </div>
        {pending ? <LoaderCircle aria-label="Starting" className="size-4 animate-spin" /> : null}
      </div>

      {outcome?.kind === "started" ? (
        phase === "failed" ? (
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <CircleX aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 break-words">
              {data?.error?.message ?? "The stream failed to start."}
              {data?.error?.code ? ` (${data.error.code})` : ""}
            </span>
          </p>
        ) : phase === "ended" ? (
          <p role="status" className="text-sm text-muted-foreground">
            The stream ended. {endedReasonText(data?.reason ?? null)}
          </p>
        ) : (
          <>
            <PhaseSteps phase={phase} />
            <p className="text-xs text-muted-foreground">
              {phase === "playing"
                ? "Media is flowing. The engine keeps it running for about a minute unless someone plays it."
                : "Starting with no viewer attached. The engine keeps it for about a minute after the latest start."}
              {data?.peers !== null && data?.peers !== undefined ? ` Peers: ${data.peers}.` : ""}
            </p>
          </>
        )
      ) : null}

      {outcome?.kind === "error" ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <CircleX aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">
            {tvbusOff ? (
              <TvbusOff engine={engine} />
            ) : (
              `${outcome.error.message}${outcome.error.code ? ` (${outcome.error.code})` : ""}`
            )}
          </span>
        </p>
      ) : null}

      {origin && managedHls ? (
        <p role="status" data-testid="managed-hls" className="text-sm text-muted-foreground">
          This stream comes from an external HLS origin. {engine.name} relays it with managed HLS,
          so it starts when someone plays it.
        </p>
      ) : null}

      {origin && !managedHls && !features.isPending ? (
        <div className="-m-4">
          <PlaybackFallback
            engine={engine}
            network={network}
            selector={selector}
            reason={{ kind: "origin" }}
          />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {!origin || managedHls ? (
          <Button type="button" size="sm" onClick={onPlay}>
            <MonitorPlay aria-hidden />
            Watch in browser
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={onStartAgain}>
          <RotateCcw aria-hidden />
          Start again
        </Button>
      </div>
    </section>
  );
}
