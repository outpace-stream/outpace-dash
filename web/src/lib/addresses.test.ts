import { describe, expect, it } from "vitest";

import {
  listAddresses,
  parseCustomAddress,
  parseEngineNetwork,
  rendererAddresses,
  sameNetwork,
} from "@/lib/addresses";

const SUMMARY = {
  config: { listen: { http: "0.0.0.0:6878" } },
  http_addresses: [
    { interface: "eth0", address: "192.168.1.19", prefix_length: 24, port: 6878 },
    { interface: "priv0", address: "192.168.100.25", prefix_length: 24, port: 6878 },
  ],
  network: { inbound: { advertised: true, observed_ip: "203.0.113.7" } },
};
const ENGINE = { id: "home", publicUrl: "http://192.168.1.19:6878/", addresses: [] };

function at(hostname: string) {
  return { hostname, origin: `http://${hostname}:8080` };
}

function list(hostname: string, summary: unknown = SUMMARY, engine = ENGINE) {
  return listAddresses(
    engine,
    summary === null ? null : parseEngineNetwork(summary),
    [],
    at(hostname),
  );
}

describe("listAddresses", () => {
  it("picks the engine's adapter on the network the dashboard is open at", () => {
    expect(list("192.168.100.29").automatic.base).toBe("http://192.168.100.25:6878");
    expect(list("192.168.1.22").automatic.base).toBe("http://192.168.1.19:6878");
  });

  it("falls back to public_url, then to the dashboard", () => {
    expect(list("dash.example.com").automatic.base).toBe("http://192.168.1.19:6878");
    const bare = { ...ENGINE, publicUrl: null as unknown as string };
    expect(list("dash.example.com", SUMMARY, bare).automatic).toMatchObject({
      kind: "dashboard",
      base: "http://dash.example.com:8080/e/home",
    });
    expect(list("192.168.100.29", null).automatic.base).toBe("http://192.168.1.19:6878");
  });

  it("offers every address once", () => {
    expect(list("192.168.1.22").options.map(({ kind, base }) => [kind, base])).toEqual([
      ["configured", "http://192.168.1.19:6878"],
      ["adapter", "http://192.168.100.25:6878"],
      ["dashboard", "http://192.168.1.22:8080/e/home"],
      ["localhost", "http://127.0.0.1:6878"],
      ["internet", "http://203.0.113.7:6878"],
    ]);
  });

  it("hides the public IP behind a proxy and for a loopback engine", () => {
    const proxied = {
      ...SUMMARY,
      network: { inbound: { advertised: false, observed_ip: "203.0.113.7" } },
    };
    const loopback = {
      ...SUMMARY,
      config: { listen: { http: "127.0.0.1:6878" } },
      http_addresses: [],
    };
    for (const summary of [proxied, loopback]) {
      const kinds = list("192.168.1.22", summary).options.map((option) => option.kind);
      expect(kinds).not.toContain("internet");
      expect(kinds).toContain("localhost");
    }
  });

  it("offers a renderer only what it could open", () => {
    const kinds = (host: string) =>
      rendererAddresses(list(host).options, host).map((option) => option.kind);
    expect(kinds("192.168.1.22")).toEqual(["configured", "adapter", "dashboard"]);
    expect(kinds("localhost")).toEqual(["configured", "adapter"]);
  });
});

describe("parseEngineNetwork", () => {
  it("knows an engine without http_addresses takes no base_url", () => {
    expect(parseEngineNetwork({ version: "1.8.0" })).toMatchObject({
      adapters: [],
      baseUrl: false,
    });
    expect(parseEngineNetwork(SUMMARY).baseUrl).toBe(true);
  });
});

it("compares IPv4 networks", () => {
  expect(sameNetwork("192.168.100.29", "192.168.100.25", 24)).toBe(true);
  expect(sameNetwork("192.168.1.22", "192.168.100.25", 24)).toBe(false);
  expect(sameNetwork("10.0.0.1", "10.0.0.1", 32)).toBe(true);
  expect(sameNetwork("200.1.1.1", "200.1.2.2", 16)).toBe(true);
  expect(sameNetwork("dash.lan", "10.0.0.1", 8)).toBe(false);
  expect(sameNetwork("10.0.0.1", "10.0.0.2", 0)).toBe(false);
});

it("validates typed addresses", () => {
  expect(parseCustomAddress(" http://100.64.0.10:6878/ ")).toBe("http://100.64.0.10:6878");
  expect(parseCustomAddress("https://tv.example.com/outpace/")).toBe(
    "https://tv.example.com/outpace",
  );
  for (const bad of [
    "",
    "100.64.0.10:6878",
    "ftp://a",
    "http://",
    "http://u:p@a",
    "http://a?x",
    "http://a#x",
    "http://a b",
    "http://a:99999",
  ]) {
    expect(parseCustomAddress(bad), bad).toBeNull();
  }
});
