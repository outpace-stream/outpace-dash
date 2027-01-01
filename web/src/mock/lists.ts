import type { MockResponse } from "./ops.ts";

/** Synthetic channel lists for `home`; the other engines answer 404, as with lists disabled. */
const GROUPS = ["News", "Sports", "Documentaries with a remarkably long group name", ""];

/** Made-up ids, distinct so the merged view keeps every row (it drops duplicates, as the engine does). */
const channels = (count: number, label: string, from: number) =>
  Array.from({ length: count }, (_, i) => ({
    network: "ace",
    id: String(from + i).padStart(40, "0"),
    name: `Synthetic ${label} Channel ${i + 1}`,
    group: GROUPS[i % GROUPS.length] as string,
  }));

/** Renames and removals last until the mock server restarts. */
let lists = [
  {
    id: "0123456789abcdef",
    name: "Demo subscription",
    remote: true,
    failed: false,
    unsupported: 3,
    rows: channels(48, "Demo", 1),
  },
  {
    id: "fedcba9876543210",
    name: "Uploaded list with a remarkably long descriptive name",
    remote: false,
    failed: false,
    unsupported: 0,
    rows: [
      ...channels(6, "Uploaded", 101),
      // Also in the first list, so only this list names its group.
      { network: "ace", id: "1".padStart(40, "0"), name: "Synthetic Shared", group: "Regional" },
    ],
  },
];

type Item = (typeof lists)[number];
const summary = ({ rows, ...list }: Item) => ({ ...list, channels: rows.length });

export function mockListsAnswer(method: string, url: string, body?: string): MockResponse | null {
  const { pathname, searchParams } = new URL(url, "http://mock");
  if (method === "GET" && pathname === "/e/home/lists")
    return { status: 200, body: lists.map(summary) };
  const match = /^\/e\/home\/(?:lists\/([^/]+)\/?)?(channels|groups|refresh)?$/.exec(pathname);
  if (!match) return null;
  const [, id, route] = match;
  const list = lists.find((item) => item.id === id);
  if (id && !list) return { status: 404 };
  if (list && !route && method === "DELETE") {
    lists = lists.filter((item) => item !== list);
    return { status: 204 };
  }
  if (list && !route && method === "PATCH") {
    const { name } = JSON.parse(body || "{}") as { name?: string };
    if (name) list.name = name;
    return { status: 200, body: summary(list) };
  }
  if (list && route === "refresh" && method === "POST") return { status: 200, body: summary(list) };
  if (method !== "GET") return null;
  if (list && route === "groups")
    return { status: 200, body: [...new Set(list.rows.map((row) => row.group))] };
  if (route !== "channels") return null;
  const q = (searchParams.get("q") ?? "").toLowerCase();
  const group = searchParams.get("group");
  const seen = new Set<string>();
  return {
    status: 200,
    body: (list ? [list] : lists)
      .flatMap((item) => item.rows)
      .filter((row) => group === null || row.group === group)
      .filter((row) => row.name.toLowerCase().includes(q))
      .filter((row) => list || (!seen.has(row.id) && seen.add(row.id))),
  };
}
