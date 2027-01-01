import { Cast, ExternalLink, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { AddressMenu } from "@/components/AddressMenu";
import { CopyButton } from "@/components/player/CopyButton";
import { Button } from "@/components/ui/button";
import { CastDialog } from "@/features/cast/CastDialog";
import { useAddresses } from "@/lib/addresses";
import type { Engine } from "@/lib/engines";
import {
  type EngineFeatures,
  publicUrl,
  streamPath,
  useEngineFeatures,
  vlcLink,
} from "@/lib/play/api";
import { type FallbackReason, outsideSuffix } from "@/lib/play/playback";

/** Engine settings are only suggested when the engine reports them off. */
function headline(
  reason: FallbackReason,
  features: EngineFeatures | undefined,
): { title: string; body: string } {
  switch (reason.kind) {
    case "codec":
      return {
        title: "This browser cannot play this stream",
        body:
          reason.audio && features?.audioNormalization !== true
            ? `${reason.detail} Play it in VLC or another player, or turn on audio normalization on the engine.`
            : `${reason.detail} Play it in VLC or another player.`,
      };
    case "origin":
      return {
        title: "External HLS source",
        body:
          features?.managedHls === true
            ? "This stream comes from an external HLS origin. The dashboard does not relay other hosts, so it cannot play here. Open it in a player."
            : "This stream comes from an external HLS origin. The dashboard does not relay other hosts, so it cannot play here. Open it in a player, or enable managed HLS on the engine (OUTPACE_MANAGED_HLS=1) to relay it through the engine.",
      };
    case "browser":
      return {
        title: "This browser cannot play HLS",
        body: "It supports neither Media Source Extensions nor native HLS. Open the stream in a player instead.",
      };
    case "error":
      return {
        title: "Playback failed in the browser",
        body: `${reason.detail} An outside player may still work.`,
      };
  }
}

/**
 * Shown instead of the video when the browser cannot play a stream: the engine's own URL to copy,
 * an Open in VLC link and Cast. These use the engine's public URL, never the proxied one; Cast
 * sends the engine only the stream id, and the engine gives the renderer its own URL.
 */
export function PlaybackFallback({
  engine,
  network,
  selector,
  reason,
}: {
  engine: Engine;
  network: string;
  selector: string;
  reason: FallbackReason;
}) {
  const features = useEngineFeatures(engine.id).data;
  // Tri-state, as on the Overview: only an engine that reports casting off loses the
  // button. One that does not say (older engines) keeps it, and the picker explains.
  const castOff = features?.cast === false;
  const [casting, setCasting] = useState(false);
  const { title, body } = headline(reason, features);
  const addresses = useAddresses(engine);
  // The dashboard refuses redirects to outside hosts, so it can't relay an external origin.
  const relayed = reason.kind === "origin" && addresses?.selected.kind === "dashboard";
  const url = relayed
    ? null
    : publicUrl(
        addresses?.selected.base ?? null,
        streamPath(network, selector, outsideSuffix(reason)),
      );
  const noUrl =
    "The dashboard does not relay external sources. Pick another address of the engine.";

  return (
    <div data-testid="playback-fallback" className="flex min-w-0 flex-col gap-3 p-4">
      <div className="flex items-start gap-2">
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0">
          <p className="font-medium">{title}</p>
          <p className="text-sm text-muted-foreground">{body}</p>
        </div>
      </div>
      {url ? (
        <input
          readOnly
          aria-label="Engine URL"
          value={url}
          onFocus={(event) => event.currentTarget.select()}
          className="w-full min-w-0 rounded-md border bg-background px-3 py-2 font-mono text-xs"
        />
      ) : (
        <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
          {noUrl}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <CopyButton text={url} disabledReason={noUrl} />
        {addresses ? (
          <AddressMenu addresses={addresses} size="sm">
            {url ? (
              <Button asChild size="sm" variant="outline">
                <a href={vlcLink(url)}>
                  <ExternalLink aria-hidden />
                  Open in VLC
                </a>
              </Button>
            ) : (
              <Button size="sm" variant="outline" disabled title={noUrl}>
                <ExternalLink aria-hidden />
                Open in VLC
              </Button>
            )}
          </AddressMenu>
        ) : null}
        {castOff ? (
          <Button size="sm" variant="outline" disabled title="Casting is off on this engine">
            <Cast aria-hidden />
            Cast
          </Button>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setCasting(true)}>
            <Cast aria-hidden />
            Cast
          </Button>
        )}
      </div>
      <CastDialog
        subject={
          casting
            ? {
                engineId: engine.id,
                engineName: engine.name,
                network,
                id: selector,
                name: selector,
              }
            : null
        }
        onClose={() => setCasting(false)}
      />
    </div>
  );
}
