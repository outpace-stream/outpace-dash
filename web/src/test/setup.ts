import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, beforeAll } from "vitest";

import { resetAddressMemory } from "@/lib/addresses";
import { resetGeoip } from "@/lib/geoip";
import { resetMockAddresses } from "@/mock/addresses";

// Cold runs (a fresh transform cache, many files in parallel) can take longer than the default
// 1000 ms for a `findBy` to see a lazily loaded page.
configure({ asyncUtilTimeout: 5000 });

// The router loads pages (and the peers tab) as lazy chunks. Importing them before any test runs
// means a test never races the first transform of a chunk; later imports hit the module cache.
beforeAll(async () => {
  await Promise.all([
    import("@/pages/OverviewPage"),
    import("@/pages/PlayPage"),
    import("@/pages/BroadcastsPage"),
    import("@/features/ops/SupportPage"),
    import("@/features/cast/CastPage"),
    import("@/features/ops/OriginHlsPage"),
    import("@/features/ops/EnginePage"),
    import("@/components/streams/PeersTab"),
  ]);
}, 30_000);

afterEach(() => {
  cleanup();
  resetGeoip();
  resetAddressMemory();
  resetMockAddresses();
});
