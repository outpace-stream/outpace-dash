import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { vi } from "vitest";

import { Player } from "@/components/player/Player";
import type { Engine } from "@/lib/engines";

export const SELECTOR = "cid:0123456789abcdef0123456789abcdef01234567";

export function engine(overrides: Partial<Engine> = {}): Engine {
  return {
    id: "far",
    name: "Far engine",
    publicUrl: "https://engine.example.com",
    addresses: [],
    directVideo: true,
    reachable: true,
    version: "1.6.0",
    dashboardAddress: null,
    ...overrides,
  };
}

/** MSE present, media element methods stubbed (jsdom implements neither). */
export function stubMediaEnvironment() {
  // currentEnvironment only checks that the constructor exists.
  const mediaSource = Object.assign(() => {}, { isTypeSupported: () => true });
  vi.stubGlobal("MediaSource", mediaSource);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  // Status polling goes through the proxy; a running stream keeps the player loading.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ phase: "buffering" })),
  );
}

export function renderPlayer(target: Engine) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Player engine={target} network="ace" selector={SELECTOR} phoneFullscreen={false} />
    </QueryClientProvider>,
  );
}
