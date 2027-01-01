import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";

import { isEngineId } from "@/lib/engines";

/**
 * Client for the dashboard server's merged event feed, `GET /api/events` (Server-Sent Events).
 * One `EventSource` serves the whole app (and every visible tab of it, see {@link EventFeed}):
 * components state which streams they want detail for (`useEventFeed({ streams })`), the client
 * asks the server for the union, and messages reach subscribers through a small typed bus. The browser reconnects by itself after the server's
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

const HEX40 = /^[0-9a-fA-F]{40}$/;
const KEY_NAME = /^[0-9a-fA-F]{64}(?:[/~][a-z0-9][a-z0-9._-]{0,63})?$/;
const ENGINE_PART = /^[a-z0-9-]{1,64}$/;
const NETWORK_PART = /^[A-Za-z0-9_-]{1,32}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it finds.
const BAD_ID_CHARS = /[\u0000-\u001f\u007f-\u009f,]/;

/**
 * Whether the server accepts a `<engine>:<network>:<id>` key, with the same rules it applies
 * (the engine's own: `cid:` and `ih:` take 40 hex digits on `ace`, `key:` 64 hex digits and an
 * optional lowercase label, ids up to 512 bytes). The server ignores entries that fail.
 */
export function isValidStreamKey(key: string): boolean {
  const first = key.indexOf(":");
  const second = key.indexOf(":", first + 1);
  if (first < 0 || second < 0) return false;
  const engine = key.slice(0, first);
  const network = key.slice(first + 1, second);
  const id = key.slice(second + 1);
  if (!ENGINE_PART.test(engine) || !NETWORK_PART.test(network)) return false;
  if (id.length === 0 || new TextEncoder().encode(id).length > 512 || BAD_ID_CHARS.test(id)) {
    return false;
  }
  if (network !== "ace") return true;
  if (id.startsWith("cid:") || id.startsWith("ih:"))
    return HEX40.test(id.slice(id.indexOf(":") + 1));
  if (id.slice(0, 4).toLowerCase() === "key:") return KEY_NAME.test(id.slice(4));
  return true;
}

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

/**
 * The `?streams=` value for `<engine>:<network>:<id>` keys, deduplicated in first-requested
 * order and capped at {@link MAX_FEED_STREAMS} (later requests are the ones left out).
 */
export function streamsQuery(keys: Iterable<string>): string {
  const list = [...new Set(keys)].slice(0, MAX_FEED_STREAMS);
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

/** The part of `BroadcastChannel` the client uses; tests pass a fake. */
export interface ChannelLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

/** Page visibility: `document` in the app, a fake in tests. */
export interface VisibilityLike {
  hidden(): boolean;
  /** Calls `onChange` when visibility changes; returns the unsubscribe. */
  subscribe(onChange: () => void): () => void;
}

export interface EventFeedOptions {
  create?: EventSourceFactory | null;
  url?: string;
  /** Settle delay before reopening with a changed stream list. */
  debounceMs?: number;
  /** Wait before retrying after the server refused the connection (for example `503`). */
  retryMs?: number;
  /**
   * Opens the channel tabs of one origin share the connection over. Without it every tab opens
   * its own connection.
   */
  channel?: ((name: string) => ChannelLike) | null;
  /** Without it the tab counts as always visible. */
  visibility?: VisibilityLike | null;
  /** A hidden tab releases the connection (or its share in it) after this long. */
  hiddenMs?: number;
  /** The leader tab's heartbeat; followers take over after three missed beats. */
  heartbeatMs?: number;
  /** How long a joining tab listens for a leader before it becomes the leader. */
  claimMs?: number;
}

type Listener = (message: FeedMessage) => void;

/** A message on the tabs' channel. */
type TabMessage =
  /** The leader's heartbeat; also its answer to `who`. */
  | { t: "beat"; from: string }
  /** A tab joining asks whether a leader exists. */
  | { t: "who"; from: string }
  /**
   * A follower's requested streams, and the message types it listens for beyond
   * {@link FEED_TYPES} (sent when either changes and when it starts following).
   */
  | { t: "want"; from: string; streams: string[]; types: string[] }
  /** A tab leaves (closing, hidden, or no longer using the feed). */
  | { t: "bye"; from: string }
  /** The leader's connection and engine links. */
  | { t: "state"; from: string; state: FeedState }
  /** One feed message, relayed by the leader (to one tab when `to` is set). */
  | { t: "msg"; from: string; to?: string; type: string; data: string; lastEventId: string };

type Role = "off" | "joining" | "follower" | "leader";

const OPEN = 1;
const CLOSED = 2;
/**
 * The tabs' channel. The version changes whenever the messages below change, so tabs still
 * running an older build keep to themselves instead of misreading each other.
 */
export const CHANNEL_NAME = "outpace-dash:events:v2";

/** Most extra message types one follower may ask the leader to relay. */
const MAX_RELAY_TYPES = 32;
const TYPE_NAME = /^[A-Za-z0-9_-]{1,64}$/;

const isKnownType = (type: string) =>
  type === "*" || (FEED_TYPES as readonly string[]).includes(type);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

/** Checks a channel message's shape: other tabs (or other builds) are not trusted blindly. */
function isTabMessage(value: unknown): value is TabMessage {
  if (!isObject(value) || typeof value.from !== "string") return false;
  switch (value.t) {
    case "beat":
    case "who":
    case "bye":
      return true;
    case "want":
      return isStringArray(value.streams) && isStringArray(value.types);
    case "state":
      return (
        isObject(value.state) &&
        (value.state.connection === "unavailable" ||
          value.state.connection === "connecting" ||
          value.state.connection === "open") &&
        isObject(value.state.engines)
      );
    case "msg":
      return (
        typeof value.type === "string" &&
        typeof value.data === "string" &&
        typeof value.lastEventId === "string" &&
        (value.to === undefined || typeof value.to === "string")
      );
    default:
      return false;
  }
}

function warnDropped(keys: readonly string[]) {
  if (keys.length > 0 && import.meta.env?.DEV) {
    console.warn("event feed: ignoring invalid stream keys", keys);
  }
}

/**
 * The shared feed connection. It opens while anything retains it, reopens (after `debounceMs`)
 * when the union of retained streams changes, and closes when the last holder releases it.
 *
 * Connections are scarce: the dashboard server speaks HTTP/1.1, where browsers allow about six
 * connections per host across all tabs, so a feed per tab would soon starve every other request.
 * Two things keep the count down:
 *
 * - A tab hidden for `hiddenMs` releases its connection (or its share in the tabs' one) and
 *   takes it back when shown again.
 * - With a channel (`BroadcastChannel`), the visible tabs of one origin elect a leader that holds
 *   the only connection, asks for the union of every tab's streams and relays each message to
 *   the others. Without one, each visible tab holds its own.
 */
export class EventFeed {
  private readonly create: EventSourceFactory | null;
  private readonly url: string;
  private readonly debounceMs: number;
  private readonly retryMs: number;
  private readonly openChannel: ((name: string) => ChannelLike) | null;
  private readonly visibility: VisibilityLike | null;
  private readonly hiddenMs: number;
  private readonly heartbeatMs: number;
  private readonly claimMs: number;
  private readonly tabId = Math.random().toString(36).slice(2) + Date.now().toString(36);

  private source: EventSourceLike | null = null;
  private query = "";
  private holders = new Map<symbol, readonly string[]>();
  /** Debounced reopen, or the wait before retrying a refused connection. */
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retrying = false;
  private listeners = new Map<string, Set<Listener>>();
  private watchers = new Set<() => void>();
  private state: FeedState;

  /** False once the tab has been hidden for `hiddenMs`. */
  private awake = true;
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  private stopVisibility: (() => void) | null = null;

  private channel: ChannelLike | null = null;
  private role: Role = "off";
  private roleTimer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval> | null = null;
  /** Leader: each follower's streams and when it last said so. */
  private followers = new Map<string, { streams: readonly string[]; seen: number }>();
  /** Leader: extra message types followers asked to have relayed. */
  private relayed = new Set<string>();
  /** Leader: the last snapshot per engine, replayed to tabs that join. */
  private snapshots = new Map<string, { data: string; lastEventId: string }>();
  /** Follower: the streams last sent to the leader. */
  private sentWant = "";
  /** Follower: the leader's tab id. */
  private leaderId: string | null = null;
  /** Leader that took over from another: the first open waits for the followers' `want`. */
  private settleFirst = false;
  /** The last `snapshot` delivered per engine, to drop identical repeats. */
  private delivered = new Map<string, string>();
  /**
   * When each engine's last engine-built (not polled) `snapshot` arrived, identical repeats
   * included: they are dropped before reaching listeners, but still prove the engine is live.
   */
  private arrivals = new Map<string, number>();

  constructor(options: EventFeedOptions) {
    this.create = options.create ?? null;
    this.url = options.url ?? "/api/events";
    this.debounceMs = options.debounceMs ?? 250;
    this.retryMs = options.retryMs ?? 5_000;
    this.openChannel = options.channel ?? null;
    this.visibility = options.visibility ?? null;
    this.hiddenMs = options.hiddenMs ?? 5_000;
    this.heartbeatMs = options.heartbeatMs ?? 1_000;
    this.claimMs = options.claimMs ?? 150;
    this.state = { connection: this.create ? "connecting" : "unavailable", engines: {} };
  }

  /** Keeps the feed open with detail for `streams`; returns the release function. */
  retain(streams: readonly string[]): () => void {
    const holder = this.createHolder();
    holder.update(streams);
    return holder.release;
  }

  /** Updating a holder preserves its priority and never briefly leaves the tab without users. */
  createHolder() {
    const id = Symbol();
    return {
      update: (streams: readonly string[]) => {
        warnDropped(streams.filter((key) => !isValidStreamKey(key)));
        this.holders.set(id, streams.filter(isValidStreamKey));
        this.watchVisibility();
        this.reconcile();
      },
      release: () => {
        this.holders.delete(id);
        this.reconcile();
      },
    };
  }

  /**
   * Calls `listener` for every message of `type` (`*` for all); returns the unsubscribe.
   * `EventSource` only delivers named events it was told to listen for, so `*` sees the
   * {@link FEED_TYPES} and any other type some tab subscribed to by name (the leader relays
   * those too); a type nobody names is not seen at all.
   */
  on(type: string, listener: Listener): () => void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
      if (type !== "*") this.source?.addEventListener(type, this.dispatch);
      // A follower asks the leader to relay a type it does not listen for already.
      if (this.role === "follower" && !isKnownType(type)) this.sendWant(false);
    }
    // A new listener has not seen the last snapshots: let the next ones through even if equal.
    if (type === "snapshot" || type === "*") this.delivered.clear();
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  getState = (): FeedState => this.state;

  /**
   * Client time the engine's last snapshot built from its own feed arrived (identical repeats
   * included, though listeners do not see those), or undefined since its last `engine_status`.
   */
  lastSnapshotAt = (engine: string): number | undefined => this.arrivals.get(engine);

  watch = (onChange: () => void): (() => void) => {
    this.watchers.add(onChange);
    return () => {
      this.watchers.delete(onChange);
    };
  };

  /** Whether this tab holds the connection: alone, or as the tabs' leader. */
  get connected(): boolean {
    return this.source !== null;
  }

  private setState(next: FeedState) {
    if (next.connection === this.state.connection && next.engines === this.state.engines) {
      return;
    }
    this.state = next;
    for (const watcher of this.watchers) watcher();
    if (this.role === "leader") this.post({ t: "state", from: this.tabId, state: next });
  }

  // -------------------------------------------------------------------------------------------
  // Visibility

  private watchVisibility() {
    if (!this.visibility || this.stopVisibility) return;
    const visibility = this.visibility;
    const onChange = () => {
      if (visibility.hidden()) {
        if (this.hiddenTimer === null && this.awake) {
          this.hiddenTimer = setTimeout(() => {
            this.hiddenTimer = null;
            this.awake = false;
            this.reconcile();
          }, this.hiddenMs);
        }
      } else {
        if (this.hiddenTimer !== null) clearTimeout(this.hiddenTimer);
        this.hiddenTimer = null;
        if (!this.awake) {
          this.awake = true;
          this.reconcile();
        }
      }
    };
    this.stopVisibility = visibility.subscribe(onChange);
    onChange();
  }

  // -------------------------------------------------------------------------------------------
  // Who holds the connection

  /** The tab wants the feed: something retains it and it has not been hidden for long. */
  private get active(): boolean {
    return this.create !== null && this.holders.size > 0 && this.awake;
  }

  /** Starts or stops taking part to match `active`, then applies the stream list. */
  private reconcile() {
    if (!this.create) return;
    if (!this.active) {
      this.leave();
      return;
    }
    if (this.role === "off") this.join();
    if (this.role === "follower") this.sendWant(false);
    if (this.role === "leader" || this.openChannel === null) this.schedule();
  }

  private join() {
    if (this.openChannel === null) {
      // No channel: this tab holds its own connection.
      this.role = "leader";
      return;
    }
    this.channel = this.openChannel(CHANNEL_NAME);
    this.channel.onmessage = (event) => {
      if (isTabMessage(event.data) && event.data.from !== this.tabId) this.receive(event.data);
    };
    this.claim();
  }

  /**
   * Asks for a leader and leads unless one answers. The random part keeps tabs that claim
   * together (the leader left or went quiet) from all leading at once, and gives a leader that
   * was only stalled (a blocked thread, a laptop waking up) time to answer and stay leader.
   * `takeover`: other tabs were following, so the first open waits for their streams.
   */
  private claim(takeover = false) {
    this.role = "joining";
    this.leaderId = null;
    this.post({ t: "who", from: this.tabId });
    const wait = this.claimMs * (1 + Math.random());
    this.setRoleTimer(setTimeout(() => this.lead(takeover), wait));
  }

  /** The page is going away (or coming back from the back/forward cache). */
  setAwake(awake: boolean) {
    if (this.awake === awake) return;
    if (this.hiddenTimer !== null) clearTimeout(this.hiddenTimer);
    this.hiddenTimer = null;
    this.awake = awake;
    this.reconcile();
  }

  private leave() {
    if (this.role === "off") {
      this.cancelTimer();
      return;
    }
    if (this.channel) {
      this.post({ t: "bye", from: this.tabId });
      this.channel.onmessage = null;
      this.channel.close();
      this.channel = null;
    }
    this.role = "off";
    this.leaderId = null;
    this.setRoleTimer(null);
    this.followers.clear();
    this.sentWant = "";
    this.relayed.clear();
    this.settleFirst = false;
    this.cancelTimer();
    this.close();
    this.setState({ connection: this.create ? "connecting" : "unavailable", engines: {} });
  }

  private lead(takeover = false) {
    this.role = "leader";
    this.leaderId = null;
    this.settleFirst = takeover;
    this.followers.clear();
    this.setState({ ...this.state, connection: "connecting" });
    this.post({ t: "beat", from: this.tabId });
    this.setRoleTimer(
      setInterval(() => {
        const stale = Date.now() - this.heartbeatMs * 3;
        let changed = false;
        for (const [id, entry] of this.followers) {
          if (entry.seen < stale) {
            this.followers.delete(id);
            changed = true;
          }
        }
        this.post({ t: "beat", from: this.tabId });
        if (changed) this.schedule();
      }, this.heartbeatMs),
    );
    this.schedule();
  }

  private follow(leader: string) {
    const wasLeader = this.role === "leader";
    this.role = "follower";
    this.leaderId = leader;
    if (wasLeader) {
      this.cancelTimer();
      this.close();
      this.followers.clear();
      this.snapshots.clear();
      this.relayed.clear();
      this.settleFirst = false;
    }
    this.sendWant(true);
    this.watchLeader();
  }

  /**
   * Follower: claims the lead when the leader goes quiet. Claiming (not leading at once) lets
   * every follower that noticed at the same moment settle on one leader, and a leader that
   * answers the claim stays leader.
   */
  private watchLeader() {
    this.setRoleTimer(setTimeout(() => this.claim(true), this.heartbeatMs * 3));
  }

  private setRoleTimer(
    timer: ReturnType<typeof setTimeout> | ReturnType<typeof setInterval> | null,
  ) {
    if (this.roleTimer !== null) {
      clearTimeout(this.roleTimer);
      clearInterval(this.roleTimer);
    }
    this.roleTimer = timer;
  }

  private post(message: TabMessage) {
    this.channel?.postMessage(message);
  }

  private sendWant(force: boolean) {
    const streams = this.ownStreams();
    const types = [...this.listeners.keys()].filter((type) => !isKnownType(type));
    const text = JSON.stringify([streams, types]);
    if (!force && text === this.sentWant) return;
    this.sentWant = text;
    this.post({ t: "want", from: this.tabId, streams, types });
  }

  private receive(message: TabMessage) {
    switch (message.t) {
      case "who":
        if (this.role === "leader") this.post({ t: "beat", from: this.tabId });
        break;
      case "beat":
        // A leader compares against its own id, a follower against its leader's.
        // Accept equal ids to refresh the current leader, but ignore a late beat from the loser.
        if (this.role === "joining" || message.from <= (this.leaderId ?? this.tabId)) {
          this.follow(message.from);
        }
        break;
      case "want":
        if (this.role === "leader") {
          const known = this.followers.has(message.from);
          const before = JSON.stringify(this.followers.get(message.from)?.streams ?? []);
          const streams = message.streams.filter(isValidStreamKey);
          for (const type of message.types.slice(0, MAX_RELAY_TYPES)) {
            if (TYPE_NAME.test(type) && !this.relayed.has(type)) {
              this.relayed.add(type);
              this.source?.addEventListener(type, this.dispatch);
            }
          }
          this.followers.set(message.from, { streams, seen: Date.now() });
          if (!known) this.greet(message.from);
          if (JSON.stringify(streams) !== before) this.schedule();
        }
        break;
      case "bye":
        if (this.role === "leader") {
          if (this.followers.delete(message.from)) this.schedule();
        } else if (this.role === "follower" && message.from === this.leaderId) {
          // The leader left: elect a new one at once.
          this.claim(true);
        }
        break;
      case "state":
        if (this.role === "follower" && message.from === this.leaderId) {
          this.setState(message.state);
        }
        break;
      case "msg":
        if (
          this.role === "follower" &&
          message.from === this.leaderId &&
          (message.to === undefined || message.to === this.tabId)
        ) {
          this.deliver(message.type, message.data, message.lastEventId);
        }
        break;
    }
  }

  /** Leader: brings a tab that just joined up to date. */
  private greet(tab: string) {
    this.post({ t: "state", from: this.tabId, state: this.state });
    for (const snapshot of this.snapshots.values()) {
      this.post({ t: "msg", from: this.tabId, to: tab, type: "snapshot", ...snapshot });
    }
  }

  // -------------------------------------------------------------------------------------------
  // The connection (alone, or as the leader)

  private ownStreams(): string[] {
    return [...this.holders.values()].flat();
  }

  /** The streams to ask for: this tab's, then the followers', in first-requested order. */
  private wanted(): string[] {
    const out = this.ownStreams();
    for (const entry of this.followers.values()) out.push(...entry.streams);
    return out;
  }

  private cancelTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.retrying = false;
  }

  /** Opens or reopens the connection to match the stream list, after a short settle. */
  private schedule() {
    if (!this.create || this.role !== "leader") return;
    // A refused connection is retried after its wait, with the list as it is then.
    if (this.retrying) return;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    // The first holder opens at once; changes settle first (a page mounting several cards), and
    // so does a takeover, so the followers' streams arrive before the first open.
    if (this.source === null && !this.settleFirst) this.apply();
    else this.timer = setTimeout(() => this.apply(), this.debounceMs);
  }

  private apply() {
    this.timer = null;
    if (this.role !== "leader") return;
    this.settleFirst = false;
    const query = streamsQuery(this.wanted());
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
        this.snapshots.clear();
        this.cancelTimer();
        this.retrying = true;
        this.timer = setTimeout(() => {
          this.timer = null;
          this.retrying = false;
          if (this.role === "leader" && this.source === null) this.apply();
        }, this.retryMs);
      }
    };
    const types = new Set<string>([...FEED_TYPES, ...this.listeners.keys(), ...this.relayed]);
    types.delete("*");
    for (const type of types) source.addEventListener(type, this.dispatch);
  }

  private close() {
    this.snapshots.clear();
    if (this.source) {
      this.source.onopen = null;
      this.source.onerror = null;
      this.source.close();
      this.source = null;
    }
  }

  private dispatch = (event: MessageEvent<string>) => {
    if (this.role === "leader" && this.channel) {
      this.post({
        t: "msg",
        from: this.tabId,
        type: event.type,
        data: event.data,
        lastEventId: event.lastEventId,
      });
    }
    this.deliver(event.type, event.data, event.lastEventId);
  };

  private deliver(type: string, data: string, lastEventId: string) {
    const message = parseFeedMessage(type, data, lastEventId);
    if (!message) return;
    if (this.role === "leader") this.track(message, data, lastEventId);
    if (message.engine) {
      if (type === "snapshot" && !message.polled) this.arrivals.set(message.engine, Date.now());
      else if (type === "engine_status" || type === "engine_removed") {
        this.arrivals.delete(message.engine);
      }
      if (type === "snapshot") {
        // A reopen (the stream list changed) or a replay to a joining tab repeats the last
        // snapshot; listeners that already have it would only do the same work again.
        if (this.delivered.get(message.engine) === data) return;
        this.delivered.set(message.engine, data);
      } else if (type === "engine_status" || type === "engine_removed") {
        this.delivered.delete(message.engine);
      }
    }
    for (const kind of [message.type, "*"]) {
      for (const listener of this.listeners.get(kind) ?? []) listener(message);
    }
  }

  /**
   * Keeps per-engine link state from `feed_hello`, `engine_status` and `engine_removed`, and the
   * last snapshot per engine for tabs that join.
   */
  private track(message: FeedMessage, data: string, lastEventId: string) {
    const connection = this.source?.readyState === OPEN ? "open" : this.state.connection;
    if (message.type === "snapshot" && message.engine) {
      this.snapshots.set(message.engine, { data, lastEventId });
    } else if (message.type === "feed_hello" && isObject(message.data)) {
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
        if (link.state !== "connected" && link.state !== "unsupported") {
          this.snapshots.delete(message.engine);
        }
        this.setState({ connection, engines: { ...this.state.engines, [message.engine]: link } });
      }
    } else if (message.type === "engine_removed" && message.engine) {
      this.snapshots.delete(message.engine);
      const { [message.engine]: _removed, ...engines } = this.state.engines;
      this.setState({ connection, engines });
    }
  }
}

function defaultFactory(): EventSourceFactory | null {
  return typeof EventSource === "undefined" ? null : (url) => new EventSource(url);
}

function defaultChannel(): ((name: string) => ChannelLike) | null {
  return typeof BroadcastChannel === "undefined" ? null : (name) => new BroadcastChannel(name);
}

function documentVisibility(): VisibilityLike | null {
  if (typeof document === "undefined") return null;
  return {
    hidden: () => document.visibilityState === "hidden",
    subscribe: (onChange) => {
      document.addEventListener("visibilitychange", onChange);
      return () => document.removeEventListener("visibilitychange", onChange);
    },
  };
}

let shared: EventFeed | null = null;

/** The app-wide feed: one connection across the origin's visible tabs. */
export function sharedEventFeed(): EventFeed {
  if (shared) return shared;
  const feed = new EventFeed({
    create: defaultFactory(),
    channel: defaultChannel(),
    visibility: documentVisibility(),
  });
  if (typeof window !== "undefined") {
    // A closing tab hands the connection over at once instead of after missed heartbeats.
    window.addEventListener("pagehide", () => feed.setAwake(false));
    window.addEventListener("pageshow", () => feed.setAwake(document.visibilityState !== "hidden"));
  }
  shared = feed;
  return feed;
}

/** Lets tests supply their own feed. */
export const EventFeedContext = createContext<EventFeed | null>(null);

export interface EventFeedHandle extends FeedState {
  /** Subscribe to messages of one type (`*` for all); returns the unsubscribe. */
  on: (type: string, listener: Listener) => () => void;
  /** See {@link EventFeed.lastSnapshotAt}: freshness that identical snapshots still renew. */
  lastSnapshotAt: (engine: string) => number | undefined;
}

/**
 * Keeps the merged feed open while mounted, with stream detail for `streams`
 * (`<engine>:<network>:<id>` keys). Returns the feed's connection, each engine's link state and
 * the message bus.
 *
 * `feed_hello` and each engine's `snapshot` can arrive again at any time: whenever the union of
 * the tabs' streams changes the feed is reopened and starts over, and a tab that joins gets the
 * last snapshots replayed. Both are idempotent: a consumer replaces its state with them rather
 * than adding to it. A snapshot identical to the last one delivered for its engine is dropped,
 * unless a `snapshot` (or `*`) listener was added since; `lastSnapshotAt` still counts it, so a
 * consumer that judges freshness by snapshots should read that rather than time its listener.
 */
export function useEventFeed(options: { streams?: readonly string[] } = {}): EventFeedHandle {
  useEventFeedStreams(options.streams);
  return useEventFeedState();
}

function useFeed() {
  return useContext(EventFeedContext) ?? sharedEventFeed();
}

/** Retain once per mount, even when the requested details change. */
export function useEventFeedStreams(streams: readonly string[] = []) {
  const feed = useFeed();
  const holder = useMemo(() => feed.createHolder(), [feed]);
  const key = JSON.stringify([...new Set(streams)]);
  useEffect(() => holder.release, [holder]);
  useEffect(() => holder.update(JSON.parse(key) as string[]), [holder, key]);
}

/** Read the feed before computing which streams to retain with useEventFeedStreams. */
export function useEventFeedState(): EventFeedHandle {
  const feed = useFeed();
  const state = useSyncExternalStore(feed.watch, feed.getState, feed.getState);
  const on = useCallback((type: string, listener: Listener) => feed.on(type, listener), [feed]);
  return useMemo(() => ({ ...state, on, lastSnapshotAt: feed.lastSnapshotAt }), [state, on, feed]);
}
