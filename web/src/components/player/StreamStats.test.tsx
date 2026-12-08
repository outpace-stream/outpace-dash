import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { StreamStats } from "@/components/player/StreamStats";
import { EventFeed, EventFeedContext, type EventSourceLike } from "@/lib/event-feed";
import { mockEngineAnswer } from "@/mock/streams";
import { stubApi } from "@/test/render";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const SELECTOR = "cid:0123456789abcdef0123456789abcdef01234567";
const STATUS = /^\/e\/home\/streams\/ace\/.*\/status$/;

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

function statusBody(): Record<string, unknown> {
  const body = mockEngineAnswer("GET", `/e/home/streams/ace/${encodeURIComponent(SELECTOR)}/status`)
    ?.body as Record<string, unknown>;
  return body;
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
  render(<StreamStats engineId="home" network="ace" selector={SELECTOR} />, { wrapper });
  const source = () => sources[sources.length - 1] as FakeSource;
  const polls = () => fetchMock.mock.calls.filter(([input]) => STATUS.test(String(input))).length;
  return { source, polls, fetchMock };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** The value shown under a stat's label. */
function stat(label: string): HTMLElement {
  const strip = screen.getByRole("region", { name: "Stream stats" });
  const term = within(strip).getByText(label, { selector: "dt" });
  return term.nextElementSibling as HTMLElement;
}

describe("StreamStats", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("polls the stream's status and shows labelled stats with units", async () => {
    const { polls, fetchMock } = setup();
    await advance(0);
    expect(polls()).toBe(1);
    const body = statusBody();
    expect(stat("Peers")).toHaveTextContent(String(body.peers));
    expect(stat("Down")).toHaveTextContent(/B\/s$/);
    expect(stat("Behind live")).not.toHaveTextContent("–");
    expect(stat("Buffer")).toHaveTextContent(/s/);
    expect(stat("State")).toHaveTextContent("Playing");
    // Bounded: one poll per interval, never a burst.
    await advance(10_000);
    expect(polls()).toBeLessThanOrEqual(6);
    // Reading stats never stops the stream.
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
  });

  it("asks the feed for this stream and stops polling while its detail arrives", async () => {
    const { source, polls, fetchMock } = setup();
    await advance(50);
    expect(source().url).toContain(`streams=${encodeURIComponent(`home:ace:${SELECTOR}`)}`);
    act(() => {
      source().open();
      source().emit("feed_hello", {
        engines: [{ engine: "home", status: { state: "connected", mode: "sse", error: null } }],
      });
    });
    const second = () =>
      source().emit("stream", {
        engine: "home",
        stream: `ace:${SELECTOR}`,
        data: { status: { ...statusBody(), peers: 42, upload_bps: 8_000 }, peers: [] },
      });
    act(second);
    await advance(10);
    expect(stat("Peers")).toHaveTextContent("42");
    expect(stat("Up")).toHaveTextContent("1.0 KB/s");

    fetchMock.mockClear();
    for (let i = 0; i < 6; i++) {
      act(second);
      await advance(1_000);
    }
    expect(polls()).toBe(0);

    // Silence: after the live timeout it polls again.
    await advance(6_000);
    expect(polls()).toBeGreaterThan(0);
  });

  it("sends nothing while the tab is hidden", async () => {
    const { polls } = setup();
    await advance(0);
    expect(polls()).toBe(1);
    act(() => focusManager.setFocused(false));
    try {
      await advance(10_000);
      expect(polls()).toBe(1);
    } finally {
      act(() => focusManager.setFocused(undefined));
    }
  });

  it("says when the engine has no session for the stream", async () => {
    vi.useRealTimers();
    const fetchMock = stubApi({
      engine: (method, url) =>
        method === "GET" && STATUS.test(url) ? new Response("gone", { status: 404 }) : undefined,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <StreamStats engineId="home" network="ace" selector={SELECTOR} />
      </QueryClientProvider>,
    );
    expect(
      await screen.findByText("The engine has no session for this stream."),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });
});
