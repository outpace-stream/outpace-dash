import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EventFeed,
  EventFeedContext,
  type EventSourceLike,
  type FeedMessage,
  parseEngineLink,
  parseFeedMessage,
  streamsQuery,
  useEventFeed,
} from "@/lib/event-feed";

const HEX = "0123456789abcdef0123456789abcdef01234567";

class FakeSource implements EventSourceLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Set<(event: MessageEvent<string>) => void>>();

  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  close() {
    this.closed = true;
    this.readyState = 2;
  }

  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  emit(type: string, data: unknown, id = "") {
    const event = new MessageEvent(type, { data: JSON.stringify(data), lastEventId: id });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function setup() {
  const sources: FakeSource[] = [];
  const feed = new EventFeed({
    create: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    debounceMs: 100,
  });
  return { feed, sources };
}

describe("parsing", () => {
  it("unwraps engine messages and keeps server messages whole", () => {
    expect(
      parseFeedMessage(
        "stream",
        JSON.stringify({ engine: "home", stream: `ace:${HEX}`, source: "poll", data: { a: 1 } }),
        "42",
      ),
    ).toEqual({
      id: 42,
      type: "stream",
      engine: "home",
      stream: `ace:${HEX}`,
      polled: true,
      data: { a: 1 },
    });
    expect(parseFeedMessage("lagged", '{"reason":"slow_consumer"}')).toEqual({
      id: null,
      type: "lagged",
      engine: null,
      stream: null,
      polled: false,
      data: { reason: "slow_consumer" },
    });
    expect(parseFeedMessage("snapshot", "{not json")).toBeNull();
    expect(parseFeedMessage("snapshot", "[1]")).toBeNull();
  });

  it("validates engine links", () => {
    expect(
      parseEngineLink({ state: "reconnecting", mode: "sse", error: "x", retry_ms: 500 }),
    ).toEqual({ state: "reconnecting", mode: "sse", error: "x", retryMs: 500 });
    expect(parseEngineLink({ state: "unsupported", mode: "poll" })?.mode).toBe("poll");
    expect(parseEngineLink({ state: "sleeping" })).toBeNull();
    expect(parseEngineLink(null)).toBeNull();
  });

  it("builds a sorted, deduplicated stream query", () => {
    expect(streamsQuery([])).toBe("");
    expect(streamsQuery([`lab:ace:${HEX}`, `home:ace:${HEX}`, `lab:ace:${HEX}`])).toBe(
      `?streams=home%3Aace%3A${HEX},lab%3Aace%3A${HEX}`,
    );
  });
});

describe("EventFeed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens one connection, tracks engine links and dispatches messages", () => {
    const { feed, sources } = setup();
    expect(feed.getState().connection).toBe("connecting");
    const releaseA = feed.retain([]);
    const releaseB = feed.retain([]);
    vi.advanceTimersByTime(500);
    expect(sources).toHaveLength(1);
    const source = sources[0] as FakeSource;
    expect(source.url).toBe("/api/events");

    const seen: FeedMessage[] = [];
    const all: string[] = [];
    feed.on("snapshot", (message) => seen.push(message));
    feed.on("*", (message) => all.push(message.type));
    source.open();
    expect(feed.getState().connection).toBe("open");

    source.emit("feed_hello", {
      engines: [
        { engine: "home", status: { state: "connecting", mode: "sse" } },
        { engine: "Bad Id", status: { state: "connected", mode: "sse" } },
      ],
    });
    expect(Object.keys(feed.getState().engines)).toEqual(["home"]);
    source.emit("engine_status", { engine: "home", data: { state: "connected", mode: "sse" } });
    source.emit("engine_status", { engine: "nas", data: { state: "unsupported", mode: "poll" } });
    expect(feed.getState().engines.home?.state).toBe("connected");
    expect(feed.getState().engines.nas?.mode).toBe("poll");
    source.emit("snapshot", { engine: "home", data: { streams: [] } }, "7");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.engine).toBe("home");
    expect(seen[0]?.id).toBe(7);
    source.emit("engine_removed", { engine: "nas", data: {} });
    expect(feed.getState().engines.nas).toBeUndefined();
    expect(all).toEqual([
      "feed_hello",
      "engine_status",
      "engine_status",
      "snapshot",
      "engine_removed",
    ]);

    // Closed only after the last holder leaves and the settle delay passes.
    releaseA();
    vi.advanceTimersByTime(500);
    expect(source.closed).toBe(false);
    releaseB();
    vi.advanceTimersByTime(500);
    expect(source.closed).toBe(true);
  });

  it("reopens with the union of requested streams, debounced", () => {
    const { feed, sources } = setup();
    const releaseA = feed.retain([`home:ace:${HEX}`]);
    expect(sources).toHaveLength(1);
    expect(sources[0]?.url).toBe(`/api/events?streams=home%3Aace%3A${HEX}`);
    const releaseB = feed.retain([`lab:ace:${HEX}`, `home:ace:${HEX}`]);
    const releaseC = feed.retain([]);
    vi.advanceTimersByTime(50);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(sources).toHaveLength(2);
    expect(sources[0]?.closed).toBe(true);
    expect(sources[1]?.url).toBe(`/api/events?streams=home%3Aace%3A${HEX},lab%3Aace%3A${HEX}`);
    // A holder without streams leaving changes nothing.
    releaseC();
    vi.advanceTimersByTime(200);
    expect(sources).toHaveLength(2);
    releaseB();
    vi.advanceTimersByTime(200);
    expect(sources).toHaveLength(3);
    releaseA();
    vi.advanceTimersByTime(200);
    expect(sources[2]?.closed).toBe(true);
  });

  it("retries after the server refuses the connection", () => {
    const { feed, sources } = setup();
    feed.retain([]);
    const source = sources[0] as FakeSource;
    source.readyState = 2;
    source.onerror?.(new Event("error"));
    expect(feed.getState().connection).toBe("connecting");
    vi.advanceTimersByTime(5_000);
    expect(sources).toHaveLength(2);
  });

  it("is inert without EventSource", () => {
    const feed = new EventFeed({ create: null });
    const release = feed.retain([]);
    release();
    expect(feed.getState().connection).toBe("unavailable");
  });
});

function Probe() {
  const state = useEventFeed({ streams: [`home:ace:${HEX}`] });
  const home = state.engines.home?.state ?? "none";
  return <p>{`${state.connection} ${home}`}</p>;
}

describe("useEventFeed", () => {
  it("exposes the link state and retains the feed while mounted", () => {
    const { feed, sources } = setup();
    const view = render(
      <EventFeedContext.Provider value={feed}>
        <Probe />
      </EventFeedContext.Provider>,
    );
    expect(screen.getByText("connecting none")).toBeInTheDocument();
    const source = sources[0] as FakeSource;
    expect(source.url).toContain("streams=");
    act(() => {
      source.open();
      source.emit("engine_status", { engine: "home", data: { state: "connected", mode: "sse" } });
    });
    expect(screen.getByText("open connected")).toBeInTheDocument();
    view.unmount();
  });
});
