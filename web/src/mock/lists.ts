import type { MockResponse } from "./ops.ts";
import { PLACEHOLDER_ID } from "./play.ts";

/** Synthetic channel lists for `home`; the other engines answer 404, as with lists disabled. */
const GROUPS = ["News", "Sports", "Documentaries with a remarkably long group name", ""];

const channels = (count: number, label: string) =>
  Array.from({ length: count }, (_, i) => ({
    network: "ace",
    id: PLACEHOLDER_ID,
    name: `Synthetic ${label} Channel ${i + 1}`,
    group: GROUPS[i % GROUPS.length] as string,
  }));

const lists = [
  {
    id: "0123456789abcdef",
    name: "Demo subscription",
    remote: true,
    failed: false,
    unsupported: 3,
    rows: channels(48, "Demo"),
  },
  {
    id: "fedcba9876543210",
    name: "Uploaded list with a remarkably long descriptive name",
    remote: false,
    failed: false,
    unsupported: 0,
    rows: channels(6, "Uploaded"),
  },
];

export function mockListsAnswer(method: string, url: string): MockResponse | null {
  const { pathname, searchParams } = new URL(url, "http://mock");
  if (method !== "GET") return null;
  if (pathname === "/e/home/lists")
    return {
      status: 200,
      body: lists.map(({ rows, ...list }) => ({ ...list, channels: rows.length })),
    };
  const match = /^\/e\/home\/(?:lists\/([^/]+)\/)?channels$/.exec(pathname);
  if (!match) return null;
  const selected = match[1] ? lists.filter((list) => list.id === match[1]) : lists;
  if (selected.length === 0) return { status: 404 };
  const q = (searchParams.get("q") ?? "").toLowerCase();
  const group = searchParams.get("group");
  return {
    status: 200,
    body: selected
      .flatMap((list) => list.rows)
      .filter((row) => group === null || row.group === group)
      .filter((row) => row.name.toLowerCase().includes(q)),
  };
}
