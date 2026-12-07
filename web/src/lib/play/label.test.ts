import { describe, expect, it } from "vitest";

import { shortSelector, streamFullName, streamLabel } from "@/lib/play/label";
import type { CurrentStream } from "@/lib/player-controller";

const ID = "0123456789abcdef0123456789abcdef01234567";

function stream(title?: string): CurrentStream {
  return {
    engine: { id: "home", name: "Home", reachable: true } as CurrentStream["engine"],
    network: "ace",
    selector: ID,
    title,
    token: 1,
  };
}

describe("stream labels", () => {
  it("shortens a long id in the middle", () => {
    expect(shortSelector(ID)).toBe("0123456789ab…234567");
    expect(shortSelector("short")).toBe("short");
  });

  it("prefers the title, then the heading, then the id", () => {
    expect(streamLabel(stream("Synthetic Demo"), "Other")).toBe("Synthetic Demo");
    expect(streamLabel(stream(), "Status title")).toBe("Status title");
    expect(streamLabel(stream(), ID)).toBe("0123456789ab…234567");
    expect(streamLabel(stream(), null)).toBe("0123456789ab…234567");
  });

  it("gives the full name with the id for a tooltip", () => {
    expect(streamFullName(stream("Synthetic Demo"), null)).toBe(`Synthetic Demo (${ID})`);
    expect(streamFullName(stream(), "Status title")).toBe(`Status title (${ID})`);
    expect(streamFullName(stream(), null)).toBe(ID);
  });
});
