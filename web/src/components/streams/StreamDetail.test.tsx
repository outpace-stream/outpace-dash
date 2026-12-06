import { render, screen } from "@testing-library/react";
import { lazy, Suspense } from "react";
import { describe, expect, it } from "vitest";

import { loadChartsTab, loadPeersTab } from "@/components/streams/StreamDetail";
import type { StreamRow } from "@/lib/monitor";

function LoadedTab() {
  return <p>peers here</p>;
}

describe("loadPeersTab", () => {
  it("shows a reload notice instead of failing the page when the chunk is gone", async () => {
    const Tab = lazy(() =>
      loadPeersTab(() =>
        Promise.reject(new TypeError("Failed to fetch dynamically imported module")),
      ),
    );
    render(
      <Suspense fallback={<p>Loading peers…</p>}>
        <Tab row={{} as StreamRow} />
      </Suspense>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Peers unavailable: reload the page.",
    );
  });

  it("renders the loaded tab", async () => {
    const Tab = lazy(() => loadPeersTab(() => Promise.resolve({ PeersTab: LoadedTab })));
    render(
      <Suspense fallback={<p>Loading peers…</p>}>
        <Tab row={{} as StreamRow} />
      </Suspense>,
    );
    expect(await screen.findByText("peers here")).toBeInTheDocument();
  });
});

describe("loadChartsTab", () => {
  it("shows a reload notice instead of failing the page when the chunk is gone", async () => {
    const Tab = lazy(() =>
      loadChartsTab(() =>
        Promise.reject(new TypeError("Failed to fetch dynamically imported module")),
      ),
    );
    render(
      <Suspense fallback={<p>Loading charts…</p>}>
        <Tab row={{} as StreamRow} />
      </Suspense>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Charts unavailable: reload the page.",
    );
  });
});
