import { describe, expect, it } from "vitest";

import { shortSelector, streamFullName, streamLabel } from "@/lib/play/label";
import type { PlayRequest } from "@/lib/player-controller";

const ID = "0123456789abcdef0123456789abcdef01234567";

function stream(title?: string): PlayRequest {
  return {
    engine: { id: "home", name: "Home", reachable: true } as PlayRequest["engine"],
    network: "ace",
    selector: ID,
    title,
  };
}

describe("stream labels", () => {
  it("shortens a long id in the middle", () => {
    expect(shortSelector(ID)).toBe("0123456789ab…234567");
    expect(shortSelector("short")).toBe("short");
  });

  it("prefers the title, then the heading, then the id", () => {
    expect(streamLabel({ ...stream("Synthetic Demo"), heading: "Other" })).toBe("Synthetic Demo");
    expect(streamLabel({ ...stream(), heading: "Status title" })).toBe("Status title");
    expect(streamLabel({ ...stream(), heading: ID })).toBe("0123456789ab…234567");
    expect(streamLabel({ ...stream(), heading: null })).toBe("0123456789ab…234567");
  });

  it("gives the full name with the id for a tooltip", () => {
    expect(streamFullName({ ...stream("Synthetic Demo"), heading: null })).toBe(
      `Synthetic Demo (${ID})`,
    );
    expect(streamFullName({ ...stream(), heading: "Status title" })).toBe(`Status title (${ID})`);
    expect(streamFullName({ ...stream(), heading: null })).toBe(ID);
  });
});
