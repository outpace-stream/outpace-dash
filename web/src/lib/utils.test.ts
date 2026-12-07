import { describe, expect, it } from "vitest";

import { plainText } from "@/lib/utils";

describe("plainText", () => {
  it("joins strings and numbers", () => {
    expect(plainText(["Kill ", "a name", "?"])).toBe("Kill a name?");
    expect(plainText(["Peers: ", 3])).toBe("Peers: 3");
    expect(plainText("Delete it")).toBe("Delete it");
  });

  it("gives up on elements and empty text", () => {
    expect(plainText(["Kill ", { type: "span" }])).toBeUndefined();
    expect(plainText(undefined)).toBeUndefined();
    expect(plainText("")).toBeUndefined();
  });
});
