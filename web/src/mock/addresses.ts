/**
 * Synthetic `/api/addresses`: named link addresses, kept per mock session. The Playwright tests
 * share one preview server, so a test that saves addresses names its own session with the cookie
 * `outpace-dash-mock-addresses=<name>`.
 */
interface MockAddress {
  engine: string;
  name: string;
  url: string;
}

const sessions = new Map<string, MockAddress[]>();
const MAX_SESSIONS = 64;

export function mockAddressSession(cookie: string): string {
  return /(?:^|;\s*)outpace-dash-mock-addresses=([^;]+)/.exec(cookie)?.[1] ?? "";
}

export function resetMockAddresses() {
  sessions.clear();
}

export function mockAddresses(
  session: string,
  method: string,
  url: string,
  body?: string,
): { status: number; body: object } {
  let list = sessions.get(session) ?? [];
  if (method === "POST") {
    const added = JSON.parse(body ?? "{}") as MockAddress;
    list = [...list.filter((a) => a.engine !== added.engine || a.url !== added.url), added];
  } else if (method === "DELETE") {
    const params = new URL(url, "http://mock.invalid").searchParams;
    const left = list.filter(
      (a) => a.engine !== params.get("engine") || a.url !== params.get("url"),
    );
    if (left.length === list.length) {
      return { status: 404, body: { error: "not_found", message: "no such saved address" } };
    }
    list = left;
  }
  if (method !== "GET") {
    const oldest = sessions.keys().next().value;
    if (sessions.size >= MAX_SESSIONS && !sessions.has(session) && oldest !== undefined) {
      sessions.delete(oldest);
    }
    sessions.set(session, list);
  }
  return { status: 200, body: { addresses: list } };
}
