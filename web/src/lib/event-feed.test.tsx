import { act, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CHANNEL_NAME,
  type ChannelLike,
  EventFeed,
  EventFeedContext,
  type EventFeedOptions,
  type EventSourceLike,
  type FeedMessage,
  isValidStreamKey,
  MAX_FEED_STREAMS,
  parseEngineLink,
  parseFeedMessage,
  streamsQuery,
  useEventFeed,
  type VisibilityLike,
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

function setup(options: Partial<EventFeedOptions> = {}, sources: FakeSource[] = []) {
  const feed = new EventFeed({
    create: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    debounceMs: 100,
    ...options,
  });
  return { feed, sources };
}

/** BroadcastChannel stand-in: delivers a copy to every other open channel, asynchronously. */
class FakeBus {
  channels = new Set<FakeChannel>();
  /** Every channel opened, in order. */
  opened: FakeChannel[] = [];
  names: string[] = [];
  open = (name: string): ChannelLike => {
    const channel = new FakeChannel(this);
    this.opened.push(channel);
    this.names.push(name);
    return channel;
  };
}

class FakeChannel implements ChannelLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  /** A crashed tab: neither sends nor receives. */
  dead = false;
  private readonly bus: FakeBus;

  constructor(bus: FakeBus) {
    this.bus = bus;
    bus.channels.add(this);
  }

  postMessage(message: unknown) {
    if (this.dead) return;
    const copy = JSON.parse(JSON.stringify(message)) as unknown;
    for (const other of this.bus.channels) {
      if (other === this || other.dead) continue;
      setTimeout(() => other.onmessage?.(new MessageEvent("message", { data: copy })), 0);
    }
  }

  close() {
    this.bus.channels.delete(this);
  }
}

class FakeVisibility implements VisibilityLike {
  isHidden = false;
  private listeners = new Set<() => void>();
  hidden = () => this.isHidden;
  subscribe = (onChange: () => void) => {
    this.listeners.add(onChange);
    return () => {
      this.listeners.delete(onChange);
    };
  };
  set(hidden: boolean) {
    this.isHidden = hidden;
    for (const listener of this.listeners) listener();
  }
}

const live = (sources: FakeSource[]) => sources.filter((source) => !source.closed);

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

  it("builds a deduplicated stream query in first-requested order", () => {
    expect(streamsQuery([])).toBe("");
    expect(streamsQuery([`lab:ace:${HEX}`, `home:ace:${HEX}`, `lab:ace:${HEX}`])).toBe(
      `?streams=lab%3Aace%3A${HEX},home%3Aace%3A${HEX}`,
    );
    // The cap leaves out the latest requests, not the alphabetically last.
    const keys = Array.from({ length: MAX_FEED_STREAMS }, (_, i) => `home:ace:s${i}`);
    expect(streamsQuery([...keys, "aaa:ace:first"])).not.toContain("aaa");
    expect(streamsQuery([...keys, "aaa:ace:first"])).toContain("home%3Aace%3As0,");
  });

  it("validates stream keys with the server's rules", () => {
    const key = "0123456789abcdef".repeat(4);
    for (const good of [
      `home:ace:${HEX}`,
      `home:ace:cid:${HEX.toUpperCase()}`,
      `home:ace:ih:${HEX}`,
      `home:ace:key:${key}`,
      `home:ace:KEY:${key}~my-label.1`,
      `home:ace:key:${key}/x`,
      "home:ace:plain-name",
      "home:other:anything goes",
    ]) {
      expect(isValidStreamKey(good), good).toBe(true);
    }
    for (const bad of [
      "home",
      "home:ace",
      "home:ace:",
      ":ace:x",
      "Home:ace:x",
      "home::x",
      "home:ace:cid:0123",
      `home:ace:ih:zz${HEX.slice(2)}`,
      "home:ace:a\nb",
      "home:ace:a,b",
      "home:ace:key:abc",
      `home:ace:key:${key}/Up`,
      `home:ace:key:${key}/`,
      `home:ace:${"a".repeat(513)}`,
    ]) {
      expect(isValidStreamKey(bad), bad).toBe(false);
    }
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

  it("retries after the server refuses the connection, and only then", () => {
    const { feed, sources } = setup();
    feed.retain([]);
    const source = sources[0] as FakeSource;
    source.readyState = 2;
    source.onerror?.(new Event("error"));
    expect(feed.getState().connection).toBe("connecting");
    // A new holder during the wait does not open early; the retry uses the list as it is then.
    feed.retain([`home:ace:${HEX}`]);
    vi.advanceTimersByTime(4_900);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(100);
    expect(sources).toHaveLength(2);
    expect(sources[1]?.url).toContain("streams=");
  });

  it("an error while a reopen is pending does not open twice", () => {
    const { feed, sources } = setup();
    feed.retain([]);
    const first = sources[0] as FakeSource;
    // A change schedules a debounced reopen; the server refuses the connection meanwhile.
    feed.retain([`home:ace:${HEX}`]);
    first.readyState = 2;
    first.onerror?.(new Event("error"));
    vi.advanceTimersByTime(4_999);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sources).toHaveLength(2);
    vi.advanceTimersByTime(10_000);
    expect(sources).toHaveLength(2);
  });

  it("drops invalid stream keys", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { feed, sources } = setup();
    feed.retain(["nope", `home:ace:${HEX}`, "home:ace:cid:12"]);
    expect(sources[0]?.url).toBe(`/api/events?streams=home%3Aace%3A${HEX}`);
    expect(warn).toHaveBeenCalledWith("event feed: ignoring invalid stream keys", [
      "nope",
      "home:ace:cid:12",
    ]);
    warn.mockRestore();
  });

  it("caps the stream list by first request", () => {
    const { feed, sources } = setup();
    feed.retain(Array.from({ length: MAX_FEED_STREAMS }, (_, i) => `home:ace:s${i}`));
    feed.retain(["aaa:ace:late"]);
    vi.advanceTimersByTime(200);
    expect(sources).toHaveLength(1);
    expect(sources[0]?.url).not.toContain("aaa");
  });

  it("releases the connection while the tab stays hidden", () => {
    const visibility = new FakeVisibility();
    const { feed, sources } = setup({ visibility, hiddenMs: 1_000 });
    feed.retain([]);
    expect(live(sources)).toHaveLength(1);
    // A short switch away keeps it.
    visibility.set(true);
    vi.advanceTimersByTime(900);
    visibility.set(false);
    vi.advanceTimersByTime(2_000);
    expect(sources).toHaveLength(1);
    expect(live(sources)).toHaveLength(1);
    // A longer one releases it, and showing the tab reopens it.
    visibility.set(true);
    vi.advanceTimersByTime(1_000);
    expect(live(sources)).toHaveLength(0);
    expect(feed.connected).toBe(false);
    visibility.set(false);
    expect(live(sources)).toHaveLength(1);
    expect(sources).toHaveLength(2);
  });

  it("does not connect while hidden from the start", () => {
    const visibility = new FakeVisibility();
    visibility.isHidden = true;
    const { feed, sources } = setup({ visibility, hiddenMs: 1_000 });
    feed.retain([]);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(1_000);
    expect(live(sources)).toHaveLength(0);
  });

  it("is inert without EventSource", () => {
    const feed = new EventFeed({ create: null });
    const release = feed.retain([]);
    release();
    expect(feed.getState().connection).toBe("unavailable");
  });
});

describe("EventFeed across tabs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const tabOptions = { heartbeatMs: 1_000, claimMs: 100, hiddenMs: 1_000 };

  function tabs(count: number, bus = new FakeBus(), sources: FakeSource[] = []) {
    const list = Array.from({ length: count }, () => {
      const visibility = new FakeVisibility();
      const { feed } = setup({ ...tabOptions, channel: bus.open, visibility }, sources);
      return { feed, visibility };
    });
    return { list, bus, sources };
  }

  const leaderOf = <T extends { feed: EventFeed }>(list: T[]) =>
    list.filter((tab) => tab.feed.connected);

  it("visible tabs share one connection for the union of their streams", async () => {
    const { list, sources } = tabs(3);
    for (const [i, tab] of list.entries()) tab.feed.retain([`home:ace:s${i}`]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(live(sources)).toHaveLength(1);
    expect(leaderOf(list)).toHaveLength(1);
    const source = live(sources)[0] as FakeSource;
    for (const i of [0, 1, 2]) expect(source.url).toContain(`home%3Aace%3As${i}`);

    // Every tab gets the messages and the link state.
    const seen = list.map(() => [] as FeedMessage[]);
    for (const [i, tab] of list.entries()) {
      tab.feed.on("snapshot", (message) => {
        seen[i]?.push(message);
      });
    }
    source.open();
    source.emit("engine_status", { engine: "home", data: { state: "connected", mode: "sse" } });
    source.emit("snapshot", { engine: "home", data: { streams: [] } }, "9");
    await vi.advanceTimersByTimeAsync(10);
    for (const [i, tab] of list.entries()) {
      expect(tab.feed.getState().connection).toBe("open");
      expect(tab.feed.getState().engines.home?.state).toBe("connected");
      expect(seen[i]?.map((message) => message.id)).toEqual([9]);
    }
  });

  it.each([
    ["a", "b"],
    ["b", "a"],
  ])("follows the winning leader when beats arrive from %s then %s", async (first, second) => {
    const { list, bus } = tabs(1);
    const follower = list[0]?.feed;
    follower?.retain([]);
    const channel = bus.open(CHANNEL_NAME);
    // Both tabs claimed at once. Only the lower id keeps leading.
    channel.postMessage({ t: "beat", from: first });
    channel.postMessage({ t: "beat", from: second });
    channel.postMessage({ t: "state", from: "a", state: { connection: "open", engines: {} } });
    await vi.advanceTimersByTimeAsync(10);
    expect(follower?.getState().connection).toBe("open");
  });

  it("a tab that joins later gets the current state and the last snapshot", async () => {
    const bus = new FakeBus();
    const sources: FakeSource[] = [];
    const first = tabs(1, bus, sources).list[0];
    first?.feed.retain([]);
    await vi.advanceTimersByTimeAsync(500);
    const source = live(sources)[0] as FakeSource;
    source.open();
    source.emit("engine_status", { engine: "home", data: { state: "connected", mode: "sse" } });
    source.emit("snapshot", { engine: "home", data: { streams: [1] } }, "4");

    const late = tabs(1, bus, sources).list[0];
    const seen: FeedMessage[] = [];
    late?.feed.on("snapshot", (message) => seen.push(message));
    late?.feed.retain([]);
    await vi.advanceTimersByTimeAsync(500);
    expect(live(sources)).toHaveLength(1);
    expect(late?.feed.getState().engines.home?.state).toBe("connected");
    expect(seen.map((message) => message.id)).toEqual([4]);
  });

  it("another tab takes over when the leader leaves", async () => {
    const { list, sources } = tabs(3);
    const releases = list.map((tab) => tab.feed.retain([]));
    await vi.advanceTimersByTimeAsync(1_000);
    const leader = leaderOf(list)[0];
    const index = leader ? list.indexOf(leader) : -1;
    releases[index]?.();
    expect(live(sources)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(500);
    expect(live(sources)).toHaveLength(1);
    expect(leaderOf(list)).toHaveLength(1);
    expect(leaderOf(list)[0]).not.toBe(leader);
  });

  it("another tab takes over when the leader vanishes without a word", async () => {
    const bus = new FakeBus();
    const { list } = tabs(2, bus);
    for (const tab of list) tab.feed.retain([]);
    await vi.advanceTimersByTimeAsync(1_000);
    const index = list.findIndex((tab) => tab.feed.connected);
    const survivor = list[1 - index];
    // The leader's tab crashed: its channel goes silent.
    const channel = bus.opened[index];
    if (channel) channel.dead = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(survivor?.feed.connected).toBe(false);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(survivor?.feed.connected).toBe(true);
  });

  it("hidden tabs give up their share; a hidden leader hands over", async () => {
    const { list, sources } = tabs(2);
    for (const tab of list) tab.feed.retain([]);
    await vi.advanceTimersByTimeAsync(1_000);
    const leader = leaderOf(list)[0];
    const other = list.find((tab) => tab !== leader);
    leader?.visibility.set(true);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(leader?.feed.connected).toBe(false);
    expect(other?.feed.connected).toBe(true);
    expect(live(sources)).toHaveLength(1);
    // All hidden: no connection at all.
    other?.visibility.set(true);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(live(sources)).toHaveLength(0);
    // Shown again: one connection.
    leader?.visibility.set(false);
    other?.visibility.set(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(live(sources)).toHaveLength(1);
  });

  it("a silent leader is replaced by one follower, not all of them", async () => {
    const bus = new FakeBus();
    const { list, sources } = tabs(5, bus);
    for (const tab of list) tab.feed.retain([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(live(sources)).toHaveLength(1);
    const index = list.findIndex((tab) => tab.feed.connected);
    const before = sources.length;
    // A crash or a blocked thread: the leader neither sends nor receives.
    const channel = bus.opened[index];
    if (channel) channel.dead = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sources.length - before).toBe(1);
    expect(leaderOf(list).filter((tab) => tab !== list[index])).toHaveLength(1);
  });

  it("a leader that wakes up in time keeps the lead", async () => {
    const bus = new FakeBus();
    const { list, sources } = tabs(3, bus);
    for (const tab of list) tab.feed.retain([]);
    await vi.advanceTimersByTimeAsync(1_000);
    const index = list.findIndex((tab) => tab.feed.connected);
    const channel = bus.opened[index];
    // Stalled (not crashed): it stops beating but still hears the claims and answers them.
    if (channel) {
      const post = channel.postMessage.bind(channel);
      let muted = true;
      channel.postMessage = (message: unknown) => {
        const who = (message as { t: string }).t;
        if (!muted) post(message);
        else if (who === "beat" && sawClaim) {
          muted = false;
          post(message);
        }
      };
      let sawClaim = false;
      const receive = channel.onmessage;
      channel.onmessage = (event) => {
        if ((event.data as { t: string }).t === "who") sawClaim = true;
        receive?.(event);
      };
    }
    const before = sources.length;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sources.length).toBe(before);
    expect(leaderOf(list)).toEqual([list[index]]);
  });

  it("a takeover opens once, with every follower's streams", async () => {
    const { list, sources } = tabs(3);
    const releases = list.map((tab, i) => tab.feed.retain([`home:ace:s${i}`]));
    await vi.advanceTimersByTimeAsync(1_000);
    const index = list.findIndex((tab) => tab.feed.connected);
    const before = sources.length;
    releases[index]?.();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sources.length - before).toBe(1);
    const source = live(sources)[0] as FakeSource;
    for (const i of [0, 1, 2].filter((i) => i !== index)) {
      expect(source.url).toContain(`home%3Aace%3As${i}`);
    }
  });

  it("ignores malformed channel messages and uses a versioned channel", async () => {
    const bus = new FakeBus();
    const { list, sources } = tabs(1, bus);
    list[0]?.feed.retain(["home:ace:s0"]);
    await vi.advanceTimersByTimeAsync(500);
    expect(bus.names).toEqual([CHANNEL_NAME]);
    expect(CHANNEL_NAME).toMatch(/:v\d+$/);
    const intruder = bus.open(CHANNEL_NAME) as FakeChannel;
    intruder.postMessage({ t: "want", from: "x", streams: "home:ace:s1", types: [] });
    intruder.postMessage({ t: "want", from: "y", streams: [1, null], types: [] });
    intruder.postMessage({ t: "want", from: "z", streams: ["home:ace:s2"] });
    intruder.postMessage({ t: "state", from: "w", state: null });
    await vi.advanceTimersByTimeAsync(500);
    expect(sources).toHaveLength(1);
    expect(list[0]?.feed.connected).toBe(true);
  });

  it("relays message types a follower asks for by name", async () => {
    const { list, sources } = tabs(2);
    for (const tab of list) tab.feed.retain([]);
    await vi.advanceTimersByTimeAsync(1_000);
    const follower = list.find((tab) => !tab.feed.connected);
    const seen: FeedMessage[] = [];
    follower?.feed.on("future_event", (message) => seen.push(message));
    await vi.advanceTimersByTimeAsync(10);
    (live(sources)[0] as FakeSource).emit("future_event", { engine: "home", data: { n: 1 } }, "3");
    await vi.advanceTimersByTimeAsync(10);
    expect(seen.map((message) => message.id)).toEqual([3]);
  });

  it("drops an identical repeated snapshot unless a listener joined since", async () => {
    const { feed, sources } = setup();
    feed.retain([]);
    const seen: FeedMessage[] = [];
    feed.on("snapshot", (message) => seen.push(message));
    const source = sources[0] as FakeSource;
    source.emit("snapshot", { engine: "home", data: { streams: [] } }, "1");
    source.emit("snapshot", { engine: "home", data: { streams: [] } }, "2");
    source.emit("snapshot", { engine: "home", data: { streams: [1] } }, "3");
    expect(seen.map((message) => message.id)).toEqual([1, 3]);
    feed.on("snapshot", () => {});
    source.emit("snapshot", { engine: "home", data: { streams: [1] } }, "4");
    expect(seen.map((message) => message.id)).toEqual([1, 3, 4]);
  });

  it("times every engine-built snapshot, identical repeats included", () => {
    vi.useFakeTimers();
    try {
      const { feed, sources } = setup();
      feed.retain([]);
      const seen: FeedMessage[] = [];
      feed.on("snapshot", (message) => seen.push(message));
      const source = sources[0] as FakeSource;
      expect(feed.lastSnapshotAt("home")).toBeUndefined();
      source.emit("snapshot", { engine: "home", data: { streams: [] } }, "1");
      const first = feed.lastSnapshotAt("home");
      vi.advanceTimersByTime(1_000);
      source.emit("snapshot", { engine: "home", data: { streams: [] } }, "2");
      expect(seen).toHaveLength(1);
      expect(feed.lastSnapshotAt("home")).toBe((first ?? 0) + 1_000);
      // Snapshots the server's polling built do not count, and a link change forgets the time.
      source.emit("snapshot", { engine: "nas", source: "poll", data: { streams: [] } }, "3");
      expect(feed.lastSnapshotAt("nas")).toBeUndefined();
      source.emit("engine_status", { engine: "home", data: { state: "reconnecting" } }, "4");
      expect(feed.lastSnapshotAt("home")).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to a connection per tab without BroadcastChannel", () => {
    const sources: FakeSource[] = [];
    setup({ channel: null }, sources).feed.retain([]);
    setup({ channel: null }, sources).feed.retain([]);
    expect(live(sources)).toHaveLength(2);
  });
});

function Probe() {
  const state = useEventFeed({ streams: [`home:ace:${HEX}`] });
  const home = state.engines.home?.state ?? "none";
  return <p>{`${state.connection} ${home}`}</p>;
}

describe("useEventFeed", () => {
  it("keeps a sole subscriber's leadership and link state while stream changes settle", () => {
    vi.useFakeTimers();
    try {
      const bus = new FakeBus();
      const { feed, sources } = setup({ channel: bus.open });
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <EventFeedContext.Provider value={feed}>{children}</EventFeedContext.Provider>
      );
      const home = `home:ace:${HEX}`;
      const lab = `lab:ace:${HEX}`;
      const { result, rerender, unmount } = renderHook(
        (stream: string) => useEventFeed({ streams: [stream] }),
        { wrapper, initialProps: home },
      );
      act(() => {
        vi.advanceTimersByTime(500);
      });
      const source = sources[0] as FakeSource;
      const post = vi.spyOn(bus.opened[0] as FakeChannel, "postMessage");
      act(() => {
        source.open();
        source.emit("engine_status", { engine: "home", data: { state: "connected", mode: "sse" } });
      });

      rerender(lab);
      expect(source.closed).toBe(false);
      expect(result.current.engines.home?.state).toBe("connected");
      rerender(home);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(sources).toHaveLength(1);
      expect(source.closed).toBe(false);

      // A settled change needs one new URL, without leaving the channel.
      rerender(lab);
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(sources).toHaveLength(2);
      expect(live(sources).map((s) => s.url)).toEqual([`/api/events${streamsQuery([lab])}`]);
      expect(result.current.engines.home?.state).toBe("connected");
      expect(bus.opened).toHaveLength(1);
      expect(post).not.toHaveBeenCalledWith(expect.objectContaining({ t: "bye" }));
      unmount();
      expect(post).toHaveBeenCalledWith(expect.objectContaining({ t: "bye" }));
      expect(live(sources)).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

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

  it("keeps `on` stable across state changes", () => {
    const { feed, sources } = setup();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <EventFeedContext.Provider value={feed}>{children}</EventFeedContext.Provider>
    );
    const { result } = renderHook(() => useEventFeed(), { wrapper });
    const first = result.current.on;
    act(() => {
      (sources[0] as FakeSource).open();
    });
    expect(result.current.connection).toBe("open");
    expect(result.current.on).toBe(first);
  });
});
