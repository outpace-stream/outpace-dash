import { describe, expect, it } from "vitest";

import { parseEngineSummary } from "@/features/ops/api";
import { mockAnswer } from "@/mock/answer";
import { mockProperties, NOW } from "@/mock/properties";

import {
  displayValue,
  formatEffect,
  formatMs,
  groupRows,
  matchesFilter,
  parseProperties,
  parseSource,
  propertyRow,
  reportsApplies,
  summaryRows,
} from "./model";

const read = (value: unknown) => ({ value, set: null, keys: null });

describe("parseProperties", () => {
  const snapshot = parseProperties(mockProperties());
  const byPath = (path: string) => {
    const found = snapshot.properties.find((item) => item.path === path);
    if (!found) throw new Error(path);
    return found;
  };

  it("reads the snapshot header", () => {
    expect(snapshot.revision).toBe(3);
    expect(snapshot.configFile).toEqual({
      path: "/var/lib/outpace/outpace.toml",
      exists: true,
      changedOnDisk: false,
    });
    // The seeded API value is planned live but needs a restart on this engine version.
    expect(snapshot.pending).toEqual({ reload: [], restart: ["store.seed.ttl_secs"] });
  });

  it("reads how this engine applies a change apart from the planned class", () => {
    expect(reportsApplies(snapshot)).toBe(true);
    const now = snapshot.properties.filter((item) => item.meta?.applies === "now");
    expect(now.map((item) => item.path).sort()).toEqual([...NOW].sort());
    expect(now).toHaveLength(11);
    expect(now.every((item) => item.meta?.apply === "live")).toBe(true);
    const seed = byPath("store.seed.max_bytes");
    expect(seed.meta?.apply).toBe("live");
    expect(seed.meta?.applies).toBe("restart");
    expect(propertyRow(seed).applies).toBe("restart");
    expect(propertyRow(byPath("engine.max_sessions")).applies).toBe("now");
  });

  it("leaves applies unset for engines that do not report it", () => {
    const body = mockProperties();
    for (const property of Object.values(body.properties)) {
      delete (property.meta as { applies?: string }).applies;
    }
    const old = parseProperties(body);
    expect(reportsApplies(old)).toBe(false);
    const seed = old.properties.find((item) => item.path === "store.seed.max_bytes");
    expect(seed && propertyRow(seed).applies).toBeNull();
    expect(seed && propertyRow(seed).apply).toBe("live");
    const odd = parseProperties({
      properties: { a: { value: 1, meta: { apply: "live", applies: "later" } } },
    });
    expect(odd.properties[0]?.meta?.applies).toBeNull();
  });

  it("reads values, sources, metadata and layers", () => {
    const window = byPath("stream.hls.window_segments");
    expect(window.value).toBe(12);
    expect(window.source).toEqual({
      layer: "env",
      env: "OUTPACE_HLS_WINDOW_SEGMENTS",
      raw: "env:OUTPACE_HLS_WINDOW_SEGMENTS",
    });
    expect(window.meta?.apply).toBe("live");
    expect(window.meta?.effect).toBe("new_hls_packagers");
    expect(window.layers.map((layer) => [layer.source.layer, layer.value, layer.line])).toEqual([
      ["default", 8, null],
      ["file", 10, 7],
      ["env", 12, null],
    ]);
    expect(byPath("http.bind").meta?.reloadUnit).toBe("http");
  });

  it("keeps secrets redacted", () => {
    const proxy = byPath("proxy.url");
    expect(proxy.value).toBeNull();
    expect(proxy.set).toBe(true);
    expect(byPath("broadcast.sources").keys).toEqual(["studio-a"]);
    expect(byPath("relay.tokens").set).toBe(false);
  });

  it("accepts layers keyed by source and a pending change", () => {
    const parsed = parseProperties({
      properties: {
        "http.bind": {
          value: "0.0.0.0:6878",
          source: "api",
          saved: true,
          pending: { needs: "reload", unit: "http", effective: "127.0.0.1:6878" },
          layers: { default: "127.0.0.1:6878", api: { value: "0.0.0.0:6878" } },
        },
        broken: "not an object",
      },
    });
    expect(parsed.properties).toHaveLength(1);
    const [bind] = parsed.properties;
    expect(bind?.saved).toBe(true);
    expect(bind?.pending).toEqual({
      needs: "reload",
      apply: null,
      unit: "http",
      effective: "127.0.0.1:6878",
      effectiveSet: null,
      blockedBy: [],
    });
    expect(bind?.layers.map((layer) => [layer.source.layer, layer.value])).toEqual([
      ["default", "127.0.0.1:6878"],
      ["api", "0.0.0.0:6878"],
    ]);
    expect(parsed.revision).toBeNull();
    expect(parsed.configFile).toBeNull();
  });

  it("rejects a body without properties", () => {
    expect(() => parseProperties({ revision: 1 })).toThrow(/Unexpected response/);
  });
});

describe("parseSource", () => {
  it("reads every layer tag", () => {
    expect(parseSource("default")?.layer).toBe("default");
    expect(parseSource("image")?.layer).toBe("image");
    expect(parseSource("cli")?.layer).toBe("cli");
    expect(parseSource("env:OUTPACE_BIND")).toEqual({
      layer: "env",
      env: "OUTPACE_BIND",
      raw: "env:OUTPACE_BIND",
    });
    expect(parseSource("plugin")).toEqual({ layer: "other", env: null, raw: "plugin" });
    expect(parseSource(null)).toBeNull();
  });
});

describe("displayValue", () => {
  it("formats by unit and type", () => {
    expect(displayValue(read(134_217_728), { path: "x", unit: "bytes" })).toMatchObject({
      text: "128.0 MiB",
      title: "134,217,728 bytes",
    });
    expect(displayValue(read(1500), { path: "x", unit: "ms" }).text).toBe("1.5 s");
    expect(displayValue(read(120), { path: "x", unit: "ms" }).text).toBe("120 ms");
    expect(displayValue(read(600), { path: "x", unit: "s" }).text).toBe("10 min");
    expect(displayValue(read(8), { path: "x", unit: "segments" })).toMatchObject({
      text: "8",
      unit: "segments",
    });
    expect(displayValue(read(true), { path: "x" })).toMatchObject({ kind: "on", text: "on" });
    expect(displayValue(read([]), { path: "x" })).toMatchObject({ kind: "empty", text: "none" });
    expect(displayValue(read(["a", "b"]), { path: "x" }).text).toBe("a, b");
    expect(displayValue(read(null), { path: "x" }).text).toBe("not set");
    expect(displayValue(read("0.0.0.0:1"), { path: "x", type: "addr" }).mono).toBe(true);
  });

  it("infers units from the key on the older summary", () => {
    expect(displayValue(read(268_435_456), { path: "vod_disk_reserve_bytes" }).text).toBe(
      "256.0 MiB",
    );
    expect(displayValue(read(5000), { path: "segment_duration_ms" }).text).toBe("5 s");
    expect(displayValue(read(45), { path: "seed_retention_secs" }).text).toBe("45 s");
  });

  it("shows secrets as set or not set", () => {
    expect(
      displayValue({ value: null, set: true, keys: null }, { path: "x", secret: true }),
    ).toEqual({ kind: "secret-set", text: "Set" });
    expect(
      displayValue({ value: null, set: true, keys: ["a"] }, { path: "x", secret: true }).text,
    ).toBe("Set: a");
    expect(
      displayValue({ value: null, set: false, keys: null }, { path: "x", secret: true }).text,
    ).toBe("Not set");
  });

  it("never shows a secret's value, even when one is sent", () => {
    for (const set of [true, false]) {
      const shown = displayValue(
        { value: "hunter2", set, keys: null },
        { path: "x", type: "string", secret: true },
      );
      expect(shown.text).toBe(set ? "Set" : "Not set");
    }
    const [secret] = parseProperties({
      properties: {
        "proxy.url": {
          value: "socks5://user:hunter2@example.com:1080",
          set: true,
          source: "env:OUTPACE_PROXY",
          layers: [
            { source: "default", value: null, set: false },
            { source: "env:OUTPACE_PROXY", value: "socks5://user:hunter2@example.com:1080" },
          ],
          meta: { type: "string", secret: true, default: "hunter2" },
        },
      },
    }).properties;
    if (!secret) throw new Error("proxy.url");
    const row = propertyRow(secret);
    const texts = [row.value.text, row.defaultText, ...row.layers.map((layer) => layer.value.text)];
    expect(texts.join(" ")).not.toContain("hunter2");
  });

  it("does not group port numbers", () => {
    expect(displayValue(read(8621), { path: "x", unit: "port" }).text).toBe("8621");
  });

  it("formats milliseconds and effects", () => {
    expect(formatMs(45_000)).toBe("45 s");
    expect(formatEffect("now")).toBe("immediately");
    expect(formatEffect("new_hls_packagers")).toBe("new HLS packagers");
  });
});

describe("rows", () => {
  const rows = parseProperties(mockProperties()).properties.map(propertyRow);
  const row = (id: string) => {
    const found = rows.find((item) => item.id === id);
    if (!found) throw new Error(id);
    return found;
  };

  it("marks the layer the engine names as in effect", () => {
    const [property] = parseProperties({
      properties: {
        "http.bind": {
          value: "127.0.0.1:1",
          source: "env:OUTPACE_BIND",
          layers: [
            { source: "default", value: "127.0.0.1:6878" },
            { source: "env:OUTPACE_BIND", value: "127.0.0.1:1" },
            { source: "env:OUTPACE_HTTP_BIND", value: "127.0.0.1:2" },
          ],
          meta: { type: "addr", env: "OUTPACE_BIND", aliases: ["OUTPACE_HTTP_BIND"] },
        },
      },
    }).properties;
    if (!property) throw new Error("http.bind");
    expect(propertyRow(property).effectiveLayer).toBe(1);
    expect(row("stream.hls.window_segments").effectiveLayer).toBe(2);
  });

  it("names a list's element type", () => {
    expect(row("http.allowed_hosts").typeText).toBe("list of string");
  });

  it("splits paths into scope and name", () => {
    const history = row("stream.hls.history.max_bytes");
    expect(history.group).toBe("stream");
    expect(history.name).toBe("hls.history.max_bytes");
    expect(history.defaultText).toBe("128.0 MiB");
    expect(history.applyNote).toBe("new HLS packagers");
    expect(row("http.bind").applyNote).toBe("http unit");
    expect(row("engine.data_dir").defaultText).toMatch(/platform data directory/);
    expect(row("discovery.resolvers").flags).toEqual(["secret", "local access"]);
  });

  it("groups by scope in engine order", () => {
    expect(groupRows(rows).map((group) => group.id)).toEqual([
      "engine",
      "http",
      "compat",
      "identity",
      "stream",
      "peer",
      "store",
      "discovery",
      "relay",
      "broadcast",
      "support",
      "cast",
      "tvbus",
      "proxy",
      "private",
      "diagnostics",
    ]);
  });

  it("filters by path, env name and doc, and by changed values", () => {
    const ids = (query: string, changed = false) =>
      rows.filter((item) => matchesFilter(item, query, changed)).map((item) => item.id);
    expect(ids("window")).toEqual(["stream.hls.window_segments"]);
    expect(ids("OUTPACE_BIND")).toEqual(["http.bind"]);
    expect(ids("experimental_ace")).toEqual(["compat.enabled"]);
    expect(ids("live playlist")).toEqual(["stream.hls.window_segments"]);
    expect(ids("", true)).toContain("store.seed.ttl_secs");
    expect(ids("", true)).not.toContain("store.seed.max_bytes");
    expect(ids("hls segment")).toContain("stream.hls.segment_packets");
  });

  it("turns the older engine summary into rows", () => {
    const summary = parseEngineSummary(mockAnswer("GET", "/e/home/engine")?.body);
    const fallback = summaryRows(summary);
    expect(fallback[0]).toMatchObject({ id: "listen.http", group: "listen", name: "http" });
    const seed = fallback.find((item) => item.id === "cache.seed_store_bytes");
    expect(seed?.value.text).toBe("128.0 MiB");
    expect(seed?.source).toBeNull();
    expect(groupRows(fallback).map((group) => group.id)).toContain("hls");
  });
});
