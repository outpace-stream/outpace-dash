import { describe, expect, it } from "vitest";

import { parseSearch, stringifySearch } from "@/router";

describe("search params", () => {
  it("parses every value as a plain string", () => {
    expect(parseSearch("?engine=2&a=true&b=null&c=1e3")).toEqual({
      engine: "2",
      a: "true",
      b: "null",
      c: "1e3",
    });
  });

  it("stringifies without JSON quoting and drops undefined", () => {
    expect(stringifySearch({ engine: "2", other: undefined })).toBe("?engine=2");
    expect(stringifySearch({})).toBe("");
  });
});
