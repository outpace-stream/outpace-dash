import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { PeersTab } from "@/components/streams/PeersTab";
import { peersKey, type StreamRow } from "@/lib/monitor";
import { TVBUS_PLACEHOLDER } from "@/mock/streams";

it.each([
  ["counts peers it does not list", 7, /^Engines before v1\.9\.0 do not list the peers/],
  ["has no peers", 0, /^No peers connected\.$/],
])("explains an empty TVBus peer list when the engine %s", (_, peers, message) => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const entry = { engineId: "home", network: "tvbus", id: TVBUS_PLACEHOLDER };
  client.setQueryData(peersKey("home", "tvbus", TVBUS_PLACEHOLDER), { state: "peers", peers: [] });
  const row = { entry, status: { phase: "playing", peers } } as unknown as StreamRow;
  render(
    <QueryClientProvider client={client}>
      <PeersTab row={row} />
    </QueryClientProvider>,
  );
  expect(screen.getByText(message)).toBeInTheDocument();
});
