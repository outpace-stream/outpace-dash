import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "@/App";

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

describe("App shell", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the server version when /healthz answers", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ status: "ok", version: "0.1.0" })),
    );
    renderApp();
    expect(screen.getByRole("navigation", { name: "Sections" })).toBeInTheDocument();
    const status = await screen.findAllByText("Dashboard server online (v0.1.0)");
    expect(status.length).toBeGreaterThan(0);
  });

  it("marks the server unreachable when /healthz fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 503 })),
    );
    renderApp();
    const status = await screen.findAllByText("Dashboard server unreachable");
    expect(status.length).toBeGreaterThan(0);
  });
});
