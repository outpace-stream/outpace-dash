import { describe, expect, it } from "vitest";

import { EngineListError, isEngineId, parseEngines } from "@/lib/engines";

describe("parseEngines", () => {
  it("maps the server shape and tolerates extra fields", () => {
    const list = parseEngines({
      engines: [
        {
          id: "home",
          name: "Home server",
          public_url: "http://192.168.1.10:6878",
          reachable: true,
          version: "1.5.0",
          dashboard_address: "172.18.0.3",
          extra: 1,
        },
        { id: "nas", reachable: false },
      ],
    });
    expect(list).toEqual({
      configError: null,
      engines: [
        {
          id: "home",
          name: "Home server",
          publicUrl: "http://192.168.1.10:6878",
          reachable: true,
          version: "1.5.0",
          dashboardAddress: "172.18.0.3",
        },
        {
          id: "nas",
          name: "nas",
          publicUrl: null,
          reachable: false,
          version: null,
          dashboardAddress: null,
        },
      ],
    });
  });

  it("drops entries without a valid id", () => {
    const list = parseEngines({ engines: [{ id: "Bad.Id" }, null, { name: "x" }] });
    expect(list.engines).toEqual([]);
  });

  it("keeps the first entry for a repeated id", () => {
    const list = parseEngines({
      engines: [
        { id: "home", name: "First" },
        { id: "home", name: "Second" },
      ],
    });
    expect(list.engines.map((engine) => engine.name)).toEqual(["First"]);
  });

  it("reports a config error", () => {
    expect(parseEngines({ engines: [], config_error: "bad" }).configError).toBe("bad");
  });

  it("rejects a body without an engine array", () => {
    expect(() => parseEngines("<!doctype html>")).toThrow(EngineListError);
    expect(() => parseEngines({})).toThrow(EngineListError);
  });
});

describe("isEngineId", () => {
  it("accepts lowercase ids with digits and dashes only", () => {
    expect(isEngineId("home-2")).toBe(true);
    expect(isEngineId("nas.lan")).toBe(false);
    expect(isEngineId("Home")).toBe(false);
    expect(isEngineId("")).toBe(false);
    expect(isEngineId("all:")).toBe(false);
  });
});
