import { describe, expect, it } from "vitest";

import { mockProperties } from "@/mock/properties";

import {
  buildPatch,
  canEdit,
  type Draft,
  diffSnapshots,
  editorKind,
  errorsByPath,
  initialInput,
  isNoop,
  parseFieldErrors,
  parseInput,
  parsePatchOutcome,
  parseSaveOutcome,
  shadowSource,
  skipReason,
} from "./edit";
import { type PropertyMeta, parseProperties, propertyRow } from "./model";

const snapshot = parseProperties(mockProperties());
const byPath = new Map(snapshot.properties.map((property) => [property.path, property]));
const prop = (path: string) => {
  const property = byPath.get(path);
  if (!property) throw new Error(path);
  return property;
};
const meta = (patch: Partial<PropertyMeta>): PropertyMeta => ({
  ...(prop("engine.max_sessions").meta as PropertyMeta),
  ...patch,
});

describe("editor kinds and starting values", () => {
  it("picks a control from the registry type", () => {
    expect(editorKind(prop("cast.enabled").meta)).toBe("bool");
    expect(editorKind(prop("engine.max_sessions").meta)).toBe("uint");
    expect(editorKind(prop("http.host_check").meta)).toBe("enum");
    expect(editorKind(prop("http.allowed_hosts").meta)).toBe("list");
    expect(editorKind(prop("broadcast.options").meta)).toBe("map");
    expect(editorKind(prop("http.bind").meta)).toBe("text");
    expect(editorKind(meta({ type: "enum", values: [] }))).toBe("text");
  });

  it("starts from the configured value, and from nothing for a secret", () => {
    expect(initialInput(prop("engine.max_sessions"))).toBe("8");
    expect(initialInput(prop("cast.enabled"))).toBe(true);
    expect(initialInput(prop("http.allowed_hosts"))).toEqual(["tv.example", "*.lan"]);
    expect(initialInput(prop("proxy.url"))).toBe("");
    expect(initialInput(prop("relay.tokens"))).toEqual([""]);
  });

  it("is read-only without metadata or with api_writable false", () => {
    const row = propertyRow(prop("engine.max_sessions"));
    expect(canEdit(row)).toBe(true);
    expect(canEdit({ ...row, property: null })).toBe(false);
    const locked = { ...prop("engine.max_sessions"), meta: meta({ apiWritable: false }) };
    expect(canEdit(propertyRow(locked))).toBe(false);
  });
});

describe("parseInput", () => {
  it("checks numbers, enums, lists and maps", () => {
    const uint = prop("engine.max_sessions").meta;
    expect(parseInput(uint, " 12 ")).toEqual({ ok: true, value: 12 });
    expect(parseInput(uint, "-1").ok).toBe(false);
    expect(parseInput(uint, "1.5").ok).toBe(false);
    expect(parseInput(uint, "99999999999999999999").ok).toBe(false);
    expect(parseInput(meta({ min: 2, max: 5 }), "1")).toEqual({
      ok: false,
      error: "The minimum is 2.",
    });
    expect(parseInput(meta({ min: 2, max: 5 }), "6")).toEqual({
      ok: false,
      error: "The maximum is 5.",
    });
    const host = prop("http.host_check").meta;
    expect(parseInput(host, "strict")).toEqual({ ok: true, value: "strict" });
    expect(parseInput(host, "loose").ok).toBe(false);
    const list = prop("http.allowed_hosts").meta;
    expect(parseInput(list, [" a ", "", "b"])).toEqual({ ok: true, value: ["a", "b"] });
    // The engine refuses an empty list.
    expect(parseInput(list, ["", " "]).ok).toBe(false);
    const map = prop("broadcast.options").meta;
    expect(parseInput(map, '{"a": "b"}')).toEqual({ ok: true, value: { a: "b" } });
    expect(parseInput(map, "[1]").ok).toBe(false);
    expect(parseInput(map, "{").ok).toBe(false);
    expect(parseInput(prop("http.bind").meta, " 0.0.0.0:1 ")).toEqual({
      ok: true,
      value: "0.0.0.0:1",
    });
  });
});

describe("buildPatch", () => {
  it("sends one body with only real changes and the base revision", () => {
    const drafts = new Map<string, Draft>([
      ["engine.max_sessions", { op: "set", input: "4" }],
      ["cast.enabled", { op: "set", input: true }],
      ["store.seed.ttl_secs", { op: "unset" }],
      ["http.bind", { op: "unset" }],
      ["proxy.url", { op: "set", input: "socks5://proxy.example:1080" }],
    ]);
    const built = buildPatch(drafts, byPath, 3);
    expect(built.body).toEqual({
      set: { "engine.max_sessions": 4, "proxy.url": "socks5://proxy.example:1080" },
      unset: ["store.seed.ttl_secs"],
      if_revision: 3,
    });
    expect(built.paths).toEqual(["engine.max_sessions", "store.seed.ttl_secs", "proxy.url"]);
    expect(built.errors.size).toBe(0);
  });

  it("keeps invalid drafts out and reports them", () => {
    const drafts = new Map<string, Draft>([["engine.max_sessions", { op: "set", input: "x" }]]);
    const built = buildPatch(drafts, byPath, null);
    expect(built.body).toEqual({});
    expect(built.errors.get("engine.max_sessions")).toMatch(/whole number/);
  });

  it("treats an empty secret and an equal value as no change", () => {
    expect(isNoop(prop("proxy.url"), { op: "set", input: "" })).toBe(true);
    expect(isNoop(prop("engine.max_sessions"), { op: "set", input: "8" })).toBe(true);
    expect(isNoop(prop("engine.max_sessions"), { op: "unset" })).toBe(true);
    expect(isNoop(prop("store.seed.ttl_secs"), { op: "unset" })).toBe(false);
  });
});

describe("answers", () => {
  it("reads a PATCH outcome", () => {
    expect(
      parsePatchOutcome({
        revision: 4,
        applied: [{ path: "engine.max_sessions", apply: "live", effect: "now" }],
        pending: [
          { path: "http.bind", needs: "restart", apply: "reload", unit: "http" },
          { path: "cast.enabled", needs: "restart", apply: "live", blocked_by: ["http.bind"] },
        ],
        unchanged: ["peer.listen"],
      }),
    ).toEqual({
      revision: 4,
      applied: [{ path: "engine.max_sessions", apply: "live", effect: "now" }],
      pending: [
        { path: "http.bind", needs: "restart", apply: "reload", blockedBy: [] },
        { path: "cast.enabled", needs: "restart", apply: "live", blockedBy: ["http.bind"] },
      ],
      unchanged: ["peer.listen"],
    });
  });

  it("maps per-property errors, cross-field ones to every path", () => {
    const errors = parseFieldErrors({
      error: {
        code: "validation_failed",
        errors: [
          { path: "http.bind", code: "invalid_value", message: "expected host:port" },
          {
            path: "stream.hls.startup_segments",
            paths: ["stream.hls.startup_segments", "stream.hls.window_segments"],
            code: "invalid_value",
            message: "must be <= stream.hls.window_segments",
          },
          { path: "nope.x", code: "unknown_property" },
        ],
      },
    });
    expect(errors[0]).toEqual({
      paths: ["http.bind"],
      code: "invalid_value",
      message: "Expected host:port",
    });
    const byPath = errorsByPath(errors);
    expect(byPath.get("stream.hls.window_segments")).toEqual([
      "Must be <= stream.hls.window_segments",
    ]);
    expect(byPath.get("nope.x")).toEqual(["The engine does not know this property."]);
  });

  it("lists what changed between two reads", () => {
    const after = structuredClone(mockProperties());
    after.revision = 4;
    (after.properties["cast.enabled"] as { value: unknown }).value = false;
    const changes = diffSnapshots(snapshot, parseProperties(after));
    expect(changes).toEqual([
      {
        path: "cast.enabled",
        before: "on (env:OUTPACE_ENABLE_CAST)",
        after: "off (env:OUTPACE_ENABLE_CAST)",
      },
    ]);
  });

  it("reads a save outcome", () => {
    expect(parseSaveOutcome({ error: { code: "x" } })).toBeNull();
    expect(
      parseSaveOutcome({
        path: "/etc/outpace.toml",
        written: ["http.bind"],
        removed: [],
        skipped: [{ path: "proxy.url", reason: "secret_from_env" }],
        shadowed: [{ path: "http.bind", by: "env:OUTPACE_BIND" }],
      }),
    ).toEqual({
      path: "/etc/outpace.toml",
      written: ["http.bind"],
      removed: [],
      skipped: [{ path: "proxy.url", reason: "secret_from_env" }],
      shadowed: [{ path: "http.bind", by: "env:OUTPACE_BIND" }],
    });
    expect(shadowSource("env:OUTPACE_BIND")).toBe("the environment (OUTPACE_BIND)");
    expect(shadowSource("cli")).toBe("--set on the command line");
    expect(skipReason("secret_from_image")).toContain("image defaults");
    expect(skipReason("not_representable")).toContain("cannot hold");
    expect(skipReason("some_new_reason")).toBe("some new reason");
  });
});
