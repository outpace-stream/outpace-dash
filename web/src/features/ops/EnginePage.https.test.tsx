// @vitest-environment-options {"url": "https://dash.example.test/"}
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { mockAnswer } from "@/mock/answer";
import { mockEngines } from "@/mock/engines";
import { renderApp } from "@/test/render";

/** The mock engines, with direct video on for `home` at `publicUrl`. */
function stubApi(publicUrl: string) {
  const engines = {
    ...mockEngines,
    engines: mockEngines.engines.map((engine) =>
      engine.id === "home" ? { ...engine, direct_video: true, public_url: publicUrl } : engine,
    ),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("/healthz")) return Response.json({ status: "ok", version: "0.1.0" });
      if (url.startsWith("/api/engines")) return Response.json(engines);
      const reply = mockAnswer(init?.method ?? "GET", url);
      if (!reply?.body) return new Response("not found", { status: 404 });
      return Response.json(reply.body, { status: reply.status });
    }),
  );
}

beforeEach(() => localStorage.clear());

afterEach(() => {
  vi.unstubAllGlobals();
});

it("says an http engine plays through an https dashboard", async () => {
  expect(window.location.protocol).toBe("https:");
  stubApi("http://192.0.2.10:6878");
  renderApp("/engine?engine=home");
  const card = await screen.findByTestId("engine-direct-video");
  expect(within(card).getByText("plays through the dashboard")).toBeInTheDocument();
  expect(card).toHaveTextContent("browsers block");
  expect(card).not.toHaveTextContent("loads this engine's video from its public URL");
});

it("loads from a loopback engine directly, as browsers allow", async () => {
  stubApi("http://127.0.0.1:6878");
  renderApp("/engine?engine=home");
  const card = await screen.findByTestId("engine-direct-video");
  expect(card).not.toHaveTextContent("browsers block");
});
