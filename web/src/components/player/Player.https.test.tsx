// @vitest-environment-options {"url": "https://dash.example.test/"}
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { FakeHls } from "@/test/fake-hls";
import { engine, renderPlayer, SELECTOR, stubMediaEnvironment } from "@/test/player";

vi.mock("hls.js", async () => ({ default: (await import("@/test/fake-hls")).FakeHls }));

beforeEach(() => {
  FakeHls.instances = [];
  stubMediaEnvironment();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("plays an http engine through the proxy on an https dashboard", async () => {
  expect(window.location.protocol).toBe("https:");
  renderPlayer(engine({ publicUrl: "http://192.168.1.10:6878" }));
  await waitFor(() => expect(FakeHls.instances.length).toBe(1));
  expect(FakeHls.instances[0]?.source).toBe(`/e/far/streams/ace/${SELECTOR}.m3u8`);
  expect(screen.getByTestId("direct-mixed-content")).toHaveTextContent("https");
  expect(screen.queryByTestId("direct-video")).toBeNull();
});

it("plays an https engine directly on an https dashboard", async () => {
  renderPlayer(engine());
  await waitFor(() => expect(FakeHls.instances.length).toBe(1));
  expect(FakeHls.instances[0]?.source).toBe(
    `https://engine.example.com/streams/ace/${SELECTOR}.m3u8`,
  );
  expect(screen.queryByTestId("direct-mixed-content")).toBeNull();
});

it("plays a loopback engine directly on an https dashboard, as browsers allow", async () => {
  renderPlayer(engine({ publicUrl: "http://127.0.0.1:6878" }));
  await waitFor(() => expect(FakeHls.instances.length).toBe(1));
  expect(FakeHls.instances[0]?.source).toBe(`http://127.0.0.1:6878/streams/ace/${SELECTOR}.m3u8`);
  expect(screen.queryByTestId("direct-mixed-content")).toBeNull();
});
