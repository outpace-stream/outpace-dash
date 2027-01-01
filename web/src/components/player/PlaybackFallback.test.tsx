import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlaybackFallback } from "@/components/player/PlaybackFallback";
import type { Engine } from "@/lib/engines";
import type { FallbackReason } from "@/lib/play/playback";

const engine = {
  id: "home",
  name: "Home server",
  publicUrl: "http://192.168.1.10:6878",
  addresses: [] as Engine["addresses"],
  reachable: true,
  version: "1.5.0",
} as Engine;

const AUDIO: FallbackReason = {
  kind: "codec",
  detail: "This browser cannot play AC-3 audio.",
  audio: true,
};

function renderWith(features: Record<string, unknown>, reason: FallbackReason) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ version: "1.5.0", features })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PlaybackFallback
        engine={engine}
        network="ace"
        selector="cid:0123456789abcdef0123456789abcdef01234567"
        reason={reason}
      />
    </QueryClientProvider>,
  );
}

describe("PlaybackFallback", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("suggests audio normalization when the engine has it off", async () => {
    renderWith({ audio_normalization: { enabled: false } }, AUDIO);
    expect(await screen.findByText(/turn on audio normalization/)).toBeInTheDocument();
  });

  it("does not suggest audio normalization when it is already on", async () => {
    renderWith({ audio_normalization: { enabled: true } }, AUDIO);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await screen.findByText(/Play it in VLC or another player\.$/);
    expect(screen.queryByText(/audio normalization/)).toBeNull();
  });

  it("keeps Cast when the engine does not report the cast feature", async () => {
    renderWith({ audio_normalization: { enabled: true } }, AUDIO);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await screen.findByText(/Play it in VLC or another player\.$/);
    expect(screen.getByRole("button", { name: "Cast" })).toBeEnabled();
  });

  it("disables Cast only when the engine reports casting off", async () => {
    renderWith({ cast: false }, AUDIO);
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Cast" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Cast" })).toHaveAttribute(
      "title",
      "Casting is off on this engine",
    );
  });
});
