import { describe, expect, it } from "vitest";

import { mockHistoryDelete, mockHistoryFor, mockHistorySession } from "@/mock/history";
import { PLACEHOLDER_ID } from "@/mock/play";

describe("mock history removal", () => {
  it("reads the session from its cookie", () => {
    expect(mockHistorySession("a=1; outpace-dash-mock-history=s1; b=2")).toBe("s1");
    expect(mockHistorySession("a=1")).toBe("");
  });

  it("removes per session and filters by engine", () => {
    const ids = (session: string, url?: string) =>
      mockHistoryFor(session, url).entries.map((e) => `${e.engine}/${e.id}`);
    expect(ids("unit-a", "/api/history?engine=home")).toHaveLength(2);
    expect(mockHistoryDelete("unit-a", "/api/history").status).toBe(400);
    const one = `/api/history?engine=home&network=ace&id=cid%3A${PLACEHOLDER_ID}`;
    expect(mockHistoryDelete("unit-a", one).status).toBe(204);
    expect(mockHistoryDelete("unit-a", one).status).toBe(404);
    expect(ids("unit-a")).toEqual([`home/ih:${PLACEHOLDER_ID}`, `nas/cid:${PLACEHOLDER_ID}`]);
    expect(mockHistoryDelete("unit-a", "/api/history?engine=home").status).toBe(204);
    expect(ids("unit-a")).toEqual([`nas/cid:${PLACEHOLDER_ID}`]);
    // Other sessions see the full list.
    expect(ids("unit-b")).toHaveLength(3);
  });
});
