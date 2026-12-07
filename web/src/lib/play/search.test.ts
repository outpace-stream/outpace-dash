import { describe, expect, it } from "vitest";

import { isNetworkName, validateWatchSearch } from "@/lib/play/search";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";

describe("validateWatchSearch", () => {
  it("keeps the scope, stream id and network", () => {
    expect(validateWatchSearch({ engine: "home", id: ID, network: "ace" })).toEqual({
      engine: "home",
      id: ID,
      network: "ace",
    });
  });

  it("drops malformed values", () => {
    expect(validateWatchSearch({ engine: "Not Valid", id: "a b", network: "ace" })).toEqual({});
    expect(validateWatchSearch({ id: ID, network: "a b" })).toEqual({ id: ID });
    expect(validateWatchSearch({ id: "x".repeat(513) })).toEqual({});
    expect(validateWatchSearch({ network: "ace" })).toEqual({});
  });

  it("keeps a malformed network for the page to reject", () => {
    expect(validateWatchSearch({ id: ID, network: "ACE/../x" })).toEqual({
      id: ID,
      network: "ACE/../x",
    });
    expect(isNetworkName("ACE/../x")).toBe(false);
    expect(isNetworkName("ace")).toBe(true);
  });
});
