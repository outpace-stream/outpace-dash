/**
 * Synthetic play history for `GET /api/history`, and `DELETE /api/history` removing from it. Only
 * the placeholder id appears here (see identifier hygiene in AGENTS.md).
 */
import { PLACEHOLDER_ID } from "./play.ts";

interface MockEntry {
  engine: string;
  network: string;
  id: string;
}

/**
 * Removals per mock session. The Playwright tests share one preview server, so a test that
 * removes entries names its own session with the cookie `outpace-dash-mock-history=<name>` and
 * the other tests keep seeing the full list. Bounded: the oldest session is forgotten.
 */
const removals = new Map<string, Set<string>>();
const MAX_SESSIONS = 64;

const entryKey = (entry: MockEntry) => `${entry.engine}/${entry.network}/${entry.id}`;

export function mockHistorySession(cookie: string): string {
  return /(?:^|;\s*)outpace-dash-mock-history=([^;]+)/.exec(cookie)?.[1] ?? "";
}

/** The history as `session` sees it, of one engine when `url` has `engine`. */
export function mockHistoryFor(session: string, url = "/api/history", now = Date.now()) {
  const removed = removals.get(session);
  const engine = new URL(url, "http://mock.invalid").searchParams.get("engine");
  return {
    entries: mockHistory(now).entries.filter(
      (e) =>
        (engine === null || e.engine === engine) &&
        !removed?.has(entryKey(e)) &&
        !removed?.has(e.engine),
    ),
  };
}

/** Answers `DELETE /api/history?engine=<id>[&network=<n>&id=<stream>]` for `session`. */
export function mockHistoryDelete(session: string, url: string): { status: number; body?: object } {
  const params = new URL(url, "http://mock.invalid").searchParams;
  const engine = params.get("engine");
  const id = params.get("id");
  const network = params.get("network");
  if (!engine) {
    return { status: 400, body: { error: "invalid_query", message: "engine is required" } };
  }
  const visible = mockHistoryFor(session, url).entries.filter(
    (e) =>
      e.engine === engine && (id === null || (e.id === id && (!network || e.network === network))),
  );
  if (id !== null && visible.length === 0) {
    return { status: 404, body: { error: "not_found", message: "no such history entry" } };
  }
  let removed = removals.get(session);
  if (!removed) {
    if (removals.size >= MAX_SESSIONS) {
      const oldest = removals.keys().next().value;
      if (oldest !== undefined) removals.delete(oldest);
    }
    removed = new Set();
    removals.set(session, removed);
  }
  if (id === null) removed.add(engine);
  else for (const e of visible) removed.add(entryKey(e));
  return { status: 204 };
}

export function mockHistory(now = Date.now()) {
  return {
    entries: [
      {
        engine: "home",
        network: "ace",
        id: `cid:${PLACEHOLDER_ID}`,
        name: "Synthetic Demo Channel",
        last_played: now - 4 * 60_000,
        plays: 3,
      },
      {
        engine: "home",
        network: "ace",
        id: `ih:${PLACEHOLDER_ID}`,
        name: null,
        last_played: now - 3 * 3_600_000,
        plays: 1,
      },
      {
        engine: "nas",
        network: "ace",
        id: `cid:${PLACEHOLDER_ID}`,
        name: "Synthetic Demo Channel 2 with a rather long name that has to be truncated",
        last_played: now - 2 * 86_400_000,
        plays: 7,
      },
    ],
  };
}
