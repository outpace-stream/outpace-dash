import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";

import { isEngineId } from "@/lib/engines";

/**
 * Client for the dashboard server's merged event feed, `GET /api/events` (Server-Sent Events).
 * One `EventSource` serves the whole app: components state which streams they want detail for
 * (`useEventFeed({ streams })`), the client asks the server for the union, and messages reach
 * subscribers through a small typed bus. The browser reconnects by itself after the server's
 * `retry:` delay, including after a final `lagged`.
 */

/** How the dashboard server reaches one engine, from `engine_status`. */
export type EngineLinkState =
  | "connecting"
  | "connected"
  | "reconnecting"
  | "unreachable"
  | "unsupported";

export interface EngineLink {
  state: EngineLinkState;
  /** `sse`: the engine's own `/events`; `poll`: the server polls its JSON routes. */
  mode: "sse" | "poll";
  error: string | null;
  /** When reconnecting: the delay before the server's next attempt. */
  retryMs: number | null;
}

/** The browser's own connection to `/api/events`. */
export type FeedConnection = "unavailable" | "connecting" | "open";

/** One message from the merged feed. */
export interface FeedMessage {
  /** The dashboard's message id (always increasing within one connection). */
  id: number | null;
  /** The SSE event type: an engine's (`snapshot`, `stream`, `stream_started`, ...) or the server's. */
  type: string;
  /** The engine the message is about; null for the server's own messages. */
  engine: string | null;
  /** On stream detail: the `<network>:<id>` key as it was requested. */
  stream: string | null;
  /** Built by the server's polling fallback (the engine has no `/events`). */
  polled: boolean;
  /** The engine's original data, or the server message's own data. */
  data: unknown;
}

export interface FeedState {
  connection: FeedConnection;
  engines: Readonly<Record<string, EngineLink>>;
}

/** Messages the server sends: its own, then the engine types it passes on. */
export const FEED_TYPES = [
  "feed_hello",
  "engine_status",
  "engine_streams",
  "engine_removed",
  "lagged",
  "hello",
  "snapshot",
  "stream",
  "stream_started",
  "stream_stopped",
  "stream_phase",
  "stream_stalled",
  "stream_recovered",
  "upstream_reconnect",
  "peer_joined",
  "peer_dropped",
  "peers_changed",
] as const;

const LINK_STATES: readonly EngineLinkState[] = [
  "connecting",
  "connected",
  "reconnecting",
  "unreachable",
  "unsupported",
];

/** Most `<engine>:<network>:<id>` entries one feed may name (the server's limit). */
export const MAX_FEED_STREAMS = 32;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates an `engine_status` data object. */
export function parseEngineLink(value: unknown): EngineLink | null {
  if (!isObject(value)) return null;
  const state = LINK_STATES.find((item) => item === value.state);
  if (!state) return null;
  return {
    state,
    mode: value.mode === "poll" ? "poll" : "sse",
    error: typeof value.error === "string" ? value.error : null,
    retryMs: typeof value.retry_ms === "number" ? value.retry_ms : null,
  };
}

/** Parses one SSE message; null when it is not a JSON object. */
export function parseFeedMessage(type: string, raw: string, lastEventId = ""): FeedMessage | null {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(body)) return null;
  const id = /^\d+$/.test(lastEventId) ? Number(lastEventId) : null;
  if (isEngineId(body.engine) && "data" in body) {
    return {
      id,
      type,
      engine: body.engine,
      stream: typeof body.stream === "string" ? body.stream : null,
      polled: body.source === "poll",
      data: body.data,
    };
  }
  return { id, type, engine: null, stream: null, polled: false, data: body };
}

/** The `?streams=` value for a set of `<engine>:<network>:<id>` keys (sorted, capped). */
export function streamsQuery(keys: Iterable<string>): string {
  const list = [...new Set(keys)].sort().slice(0, MAX_FEED_STREAMS);
  return list.length === 0 ? "" : `?streams=${list.map(encodeURIComponent).join(",")}`;
}

/** The part of `EventSource` the client uses; tests pass a fake. */
export interface EventSourceLike {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
}

export type EventSourceFactory = (url: string) => EventSourceLike;

type Listener = (message: FeedMessage) => void;

const OPEN = 1;
const CLOSED = 2;

/**
 * The shared feed connection. It opens while anything retains it, reopens (after `debounceMs`)
 * when the union of retained streams changes, and closes when the last holder releases it.
 */
export class EventFeed {
  private readonly create: EventSourceFactory | null;
  private readonly url: string;
  private readonly debounceMs: number;
  private source: EventSourceLike | null = null;
  private query = "";
  private holders = new Map<number, readonly string[]>();
  private nextHolder = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private watchers = new Set<() => void>();
  private state: FeedState;

  constructor(options: { create?: EventSourceFactory | null; url?: string; debounceMs?: number }) {
    this.create = options.create ?? null;
    this.url = options.url ?? "/api/events";
    this.debounceMs = options.debounceMs ?? 250;
    this.state = { connection: this.create ? "connecting" : "unavailable", engines: {} };
  }

  /** Keeps the feed open with detail for `streams`; returns the release function. */
  retain(streams: readonly string[]): () => void {
    const holder = this.nextHolder++;
    this.holders.set(holder, streams);
    this.schedule();
    return () => {
      this.holders.delete(holder);
      this.schedule();
    };
  }

  /** Calls `listener` for every message of `type` (`*` for all); returns the unsubscribe. */
  on(type: string, listener: Listener): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
      if (type !== "*") this.source?.addEventListener(type, this.dispatch);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  getState = (): FeedState => this.state;

  watch = (onChange: () => void): (() => void) => {
    this.watchers.add(onChange);
    return () => {
      this.watchers.delete(onChange);
    };
  };

  private setState(next: FeedState) {
    if (next.connection === this.state.connection && next.engines === this.state.engines) {
      return;
    }
    this.state = next;
    for (const watcher of this.watchers) watcher();
  }

  /** Opens, reopens or closes the connection to match the holders, after a short settle. */
  private schedule() {
    if (!this.create) return;
    if (this.timer !== null) clearTimeout(this.timer);
    const apply = () => {
      this.timer = null;
      this.apply();
    };
    // The first holder opens at once; changes settle first (a page mounting several cards).
    if (this.source === null && this.holders.size > 0) apply();
    else this.timer = setTimeout(apply, this.debounceMs);
  }

  private apply() {
    if (this.holders.size === 0) {
      this.close();
      this.setState({ connection: "connecting", engines: {} });
      return;
    }
    const query = streamsQuery([...this.holders.values()].flat());
    if (this.source !== null && query === this.query && this.source.readyState !== CLOSED) return;
    this.close();
    this.query = query;
    this.open();
  }

  private open() {
    if (!this.create) return;
    const source = this.create(`${this.url}${this.query}`);
    this.source = source;
    source.onopen = () => this.setState({ ...this.state, connection: "open" });
    source.onerror = () => {
      // The browser retries by itself unless the server refused the request outright.
      this.setState({ ...this.state, connection: "connecting" });
      if (source.readyState === CLOSED && this.source === source) {
        this.source = null;
        this.timer = setTimeout(() => {
          this.timer = null;
          if (this.holders.size > 0 && this.source === null) this.open();
        }, 5_000);
      }
    };
    const types = new Set<string>([...FEED_TYPES, ...this.listeners.keys()]);
    types.delete("*");
    for (const type of types) source.addEventListener(type, this.dispatch);
  }

  private close() {
    if (this.source) {
      this.source.onopen = null;
      this.source.onerror = null;
      this.source.close();
      this.source = null;
    }
  }

  private dispatch = (event: MessageEvent<string>) => {
    const message = parseFeedMessage(event.type, event.data, event.lastEventId);
    if (!message) return;
    this.track(message);
    for (const type of [message.type, "*"]) {
      for (const listener of this.listeners.get(type) ?? []) listener(message);
    }
  };

  /** Keeps per-engine link state from `feed_hello`, `engine_status` and `engine_removed`. */
  private track(message: FeedMessage) {
    const connection = this.source?.readyState === OPEN ? "open" : this.state.connection;
    if (message.type === "feed_hello" && isObject(message.data)) {
      const engines: Record<string, EngineLink> = {};
      const list = Array.isArray(message.data.engines) ? message.data.engines : [];
      for (const entry of list) {
        if (!isObject(entry) || !isEngineId(entry.engine)) continue;
        const link = parseEngineLink(entry.status);
        if (link) engines[entry.engine] = link;
      }
      this.setState({ connection, engines });
    } else if (message.type === "engine_status" && message.engine) {
      const link = parseEngineLink(message.data);
      if (link) {
        this.setState({ connection, engines: { ...this.state.engines, [message.engine]: link } });
      }
    } else if (message.type === "engine_removed" && message.engine) {
      const { [message.engine]: _removed, ...engines } = this.state.engines;
      this.setState({ connection, engines });
    }
  }
}

function defaultFactory(): EventSourceFactory | null {
  return typeof EventSource === "undefined" ? null : (url) => new EventSource(url);
}

let shared: EventFeed | null = null;

/** The app-wide feed (one `EventSource` per tab). */
export function sharedEventFeed(): EventFeed {
  shared ??= new EventFeed({ create: defaultFactory() });
  return shared;
}

/** Lets tests supply their own feed. */
export const EventFeedContext = createContext<EventFeed | null>(null);

export interface EventFeedHandle extends FeedState {
  /** Subscribe to messages of one type (`*` for all); returns the unsubscribe. */
  on: (type: string, listener: Listener) => () => void;
}

/**
 * Keeps the merged feed open while mounted, with stream detail for `streams`
 * (`<engine>:<network>:<id>` keys). Returns the feed's connection, each engine's link state and
 * the message bus.
 */
export function useEventFeed(options: { streams?: readonly string[] } = {}): EventFeedHandle {
  const feed = useContext(EventFeedContext) ?? sharedEventFeed();
  const key = JSON.stringify([...new Set(options.streams ?? [])].sort());
  useEffect(() => feed.retain(JSON.parse(key) as string[]), [feed, key]);
  const state = useSyncExternalStore(feed.watch, feed.getState, feed.getState);
  return useMemo(
    () => ({ ...state, on: (type: string, listener: Listener) => feed.on(type, listener) }),
    [feed, state],
  );
}
