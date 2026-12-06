import { describe, expect, it } from "vitest";

import { isNetworkName, validatePlaySearch } from "@/lib/play/search";

const ID = "cid:0123456789abcdef0123456789abcdef01234567";

describe("validatePlaySearch", () => {
  it("keeps the scope, stream id and network", () => {
    expect(validatePlaySearch({ engine: "home", id: ID, network: "ace" })).toEqual({
      engine: "home",
      id: ID,
      network: "ace",
    });
  });

  it("drops malformed values", () => {
    expect(validatePlaySearch({ engine: "Not Valid", id: "a b", network: "ace" })).toEqual({});
    expect(validatePlaySearch({ id: ID, network: "a b" })).toEqual({ id: ID });
    expect(validatePlaySearch({ id: "x".repeat(513) })).toEqual({});
    expect(validatePlaySearch({ network: "ace" })).toEqual({});
  });

  it("keeps a malformed network for the page to reject", () => {
    expect(validatePlaySearch({ id: ID, network: "ACE/../x" })).toEqual({
      id: ID,
      network: "ACE/../x",
    });
    expect(isNetworkName("ACE/../x")).toBe(false);
    expect(isNetworkName("ace")).toBe(true);
  });
});
