import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Engine } from "@/lib/engines";
import { EventFeed, EventFeedContext, type EventSourceLike } from "@/lib/event-feed";
import { useMonitor } from "@/lib/monitor";
import { mockEngineAnswer } from "@/mock/streams";
import { stubApi } from "@/test/render";

class FakeSource implements EventSourceLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  private listeners = new Map<string, Set<(event: MessageEvent<string>) => void>>();

  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  close() {
    this.readyState = 2;
  }

  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  emit(type: string, data: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(data) });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const home: Engine = {
  id: "home",
  name: "Home server",
  publicUrl: null,
  directVideo: false,
  reachable: true,
  version: "1.5.0",
  dashboardAddress: null,
} as Engine;

type Streams = { network: string; id: string }[];

function homeStreams(): Streams {
  const body = mockEngineAnswer("GET", "/e/home/streams")?.body as { streams: Streams };
  return body.streams;
}

function setup() {
  const sources: FakeSource[] = [];
  const feed = new EventFeed({
    create: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    debounceMs: 10,
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <EventFeedContext.Provider value={feed}>{children}</EventFeedContext.Provider>
    </QueryClientProvider>
  );
  const fetchMock = stubApi();
  const view = renderHook(() => useMonitor([home], null), { wrapper });
  const source = () => sources[sources.length - 1] as FakeSource;
  const snapshotData = () => ({
    engine: { active_sessions: 3, viewers: 4, occupied_sessions: 3, max_sessions: 8 },
    streams: homeStreams(),
  });
  // The first snapshot, repeated byte for byte by `second(true)`: an idle engine.
  const frozen = snapshotData();
  /**
   * One second of the engine's feed: a snapshot and detail for every requested stream (all but
   * `skip`). `identical` repeats the first snapshot exactly, which the feed drops as a repeat.
   */
  const second = (identical = false, skip: string | null = null) => {
    const current = source();
    if (current.readyState !== 1) current.open();
    current.emit("snapshot", { engine: "home", data: identical ? frozen : snapshotData() });
    const query = new URL(current.url, "http://x").searchParams.get("streams") ?? "";
    for (const key of query.split(",").filter(Boolean)) {
      const stream = key.slice(key.indexOf(":") + 1);
      if (stream === skip) continue;
      const [network, ...rest] = stream.split(":");
      const id = rest.join(":");
      const status = mockEngineAnswer(
        "GET",
        `/e/home/streams/${network}/${encodeURIComponent(id)}/status`,
      )?.body;
      current.emit("stream", {
        engine: "home",
        stream,
        data: { network, id, status: { ...(status as object), upload_bps: 8_000 }, peers: [] },
      });
    }
  };
  const polls = (pattern: RegExp) =>
    fetchMock.mock.calls.filter(([input]) => pattern.test(String(input))).length;
  return { view, source, second, polls, fetchMock };
}

const LIST = /^\/e\/home\/streams$/;
const STATUS = /^\/e\/home\/streams\/.*\/status$/;

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("useMonitor with the event feed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("polls until the engine is live on the feed, then stops polling", async () => {
    const { view, source, second, polls, fetchMock } = setup();
    await advance(0);
    expect(polls(LIST)).toBe(1);
    expect(view.result.current.engines[0]?.live).toBe(false);

    act(() => {
      source().open();
      source().emit("feed_hello", {
        engines: [{ engine: "home", status: { state: "connected", mode: "sse", error: null } }],
      });
    });
    // The first snapshot makes the engine live; its rows are then asked for detail.
    act(second);
    await advance(50);
    act(second);
    await advance(50);
    expect(source().url).toContain("streams=home%3Aace%3A");
    expect(view.result.current.engines[0]?.live).toBe(true);
    expect(view.result.current.rows.every((row) => row.live)).toBe(true);
    expect(view.result.current.totals.viewers).toBe(4);

    fetchMock.mockClear();
    for (let i = 0; i < 10; i++) {
      act(second);
      await advance(1_000);
    }
    expect(polls(LIST)).toBe(0);
    expect(polls(STATUS)).toBe(0);
    // Upload comes from the feed's upload_bps (8000 bits/s).
    expect(view.result.current.rows[0]?.status?.uploadRate).toBe(1_000);
  });

  it("falls back to polling when the engine link drops or the feed goes silent", async () => {
    const { view, source, second, polls, fetchMock } = setup();
    await advance(0);
    act(() => {
      source().open();
      source().emit("feed_hello", {
        engines: [{ engine: "home", status: { state: "connected", mode: "sse" } }],
      });
    });
    act(second);
    await advance(50);
    act(second);
    await advance(50);
    expect(view.result.current.engines[0]?.live).toBe(true);

    // The server lost the engine: polling resumes at once.
    fetchMock.mockClear();
    act(() =>
      source().emit("engine_status", {
        engine: "home",
        data: { state: "reconnecting", mode: "sse", error: null, retry_ms: 1000 },
      }),
    );
    await advance(3_500);
    expect(view.result.current.engines[0]?.live).toBe(false);
    expect(polls(LIST)).toBeGreaterThan(0);
    expect(polls(STATUS)).toBeGreaterThan(0);

    // Back on the feed, then silence: after the live timeout the monitor polls again.
    act(() =>
      source().emit("engine_status", {
        engine: "home",
        data: { state: "connected", mode: "sse", error: null, retry_ms: null },
      }),
    );
    act(second);
    await advance(50);
    expect(view.result.current.engines[0]?.live).toBe(true);
    fetchMock.mockClear();
    await advance(8_000);
    expect(view.result.current.engines[0]?.live).toBe(false);
    expect(polls(LIST)).toBeGreaterThan(0);
  });

  it("keeps an idle engine live: identical snapshots still count", async () => {
    const { view, source, second, polls, fetchMock } = setup();
    await advance(0);
    act(() => {
      source().open();
      source().emit("feed_hello", {
        engines: [{ engine: "home", status: { state: "connected", mode: "sse" } }],
      });
    });
    act(() => second(true));
    await advance(50);
    act(() => second(true));
    await advance(50);
    expect(view.result.current.engines[0]?.live).toBe(true);

    fetchMock.mockClear();
    for (let i = 0; i < 10; i++) {
      act(() => second(true));
      await advance(1_000);
    }
    expect(view.result.current.engines[0]?.live).toBe(true);
    expect(polls(LIST)).toBe(0);
    expect(polls(/^\/e\/home\/engine$/)).toBe(0);
    expect(polls(STATUS)).toBe(0);
  });

  it("polls a stream at once when the server says it does not follow it", async () => {
    const { view, source, second, polls, fetchMock } = setup();
    await advance(0);
    act(() => {
      source().open();
      source().emit("feed_hello", {
        engines: [{ engine: "home", status: { state: "connected", mode: "sse" } }],
      });
    });
    act(() => second());
    await advance(50);
    act(() => second());
    await advance(50);
    const first = view.result.current.rows[0];
    if (!first) throw new Error("no rows");
    expect(first.live).toBe(true);
    const stream = `${first.entry.network}:${first.entry.id}`;

    fetchMock.mockClear();
    // Another tab crowded this stream out of the engine's subscription.
    const others = view.result.current.rows
      .slice(1)
      .map((row) => `${row.entry.network}:${row.entry.id}`);
    act(() => source().emit("engine_streams", { engine: "home", data: { streams: others } }));
    act(() => second(false, stream));
    await advance(100);
    expect(view.result.current.rows[0]?.live).toBe(false);
    expect(view.result.current.rows[1]?.live).toBe(true);
    expect(polls(STATUS)).toBe(1);
    expect(polls(LIST)).toBe(0);
  });

  it("keeps polling an engine the server polls for us", async () => {
    const { view, source, polls } = setup();
    await advance(0);
    act(() => {
      source().open();
      source().emit("feed_hello", {
        engines: [{ engine: "home", status: { state: "unsupported", mode: "poll" } }],
      });
      source().emit("snapshot", {
        engine: "home",
        source: "poll",
        data: { engine: {}, streams: homeStreams() },
      });
    });
    await advance(7_000);
    expect(view.result.current.engines[0]?.live).toBe(false);
    expect(polls(LIST)).toBeGreaterThanOrEqual(3);
    expect(source().url).not.toContain("streams=");
  });
});
