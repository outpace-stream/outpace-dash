import type { ConfigValue, EngineSummary } from "@/features/ops/api";
import { formatBytes, humanizeKey } from "@/features/ops/format";

/**
 * Engine runtime properties (`GET /properties?meta=true&layers=true`, engine design section 4.2)
 * and the rows Settings renders from them. Parsing is tolerant like the rest of the engine API
 * code: unknown fields are ignored and missing ones become `null`. Engines without the route fall
 * back to the `GET /engine` config summary, turned into the same rows (`summaryRows`).
 */

/** Where a value comes from, lowest to highest precedence. */
export type Layer = "default" | "image" | "file" | "env" | "cli" | "api";

export interface PropertySource {
  layer: Layer | "other";
  /** The variable for `env:<NAME>` sources. */
  env: string | null;
  /** The raw tag, for anything this dashboard does not know yet. */
  raw: string;
}

export type ApplyClass = "live" | "reload" | "restart";

/**
 * What a `PATCH` does to a property on this engine version: `now` applies it when the request
 * returns (unless it is held behind a pending change), `restart` keeps it pending until the next
 * start. Engines before `meta.applies` report neither.
 */
export type Applies = "now" | "restart";

export interface PropertyMeta {
  type: string | null;
  unit: string | null;
  default: unknown;
  /** How a derived default is computed, when it has no fixed value. */
  defaultNote: string | null;
  env: string | null;
  aliases: string[];
  /** The registry's planned class: how later engine versions will apply a change. */
  apply: ApplyClass | null;
  /** How this engine version applies a change, or null when it does not say. */
  applies: Applies | null;
  /** For live properties: `now` or `new_<thing>`. */
  effect: string | null;
  /** For reload properties: the part of the engine a reload rebuilds. */
  reloadUnit: string | null;
  secret: boolean;
  localAccess: boolean;
  apiWritable: boolean | null;
  min: number | null;
  max: number | null;
  /** Allowed values of an enum. */
  values: string[] | null;
  /** Element type of a list. */
  items: string | null;
  doc: string | null;
}

/** A value as read: secrets come back as `null` with `set` (and a map's keys). */
export interface ReadValue {
  value: unknown;
  /** Only for secrets. */
  set: boolean | null;
  keys: string[] | null;
}

export interface LayerValue extends ReadValue {
  source: PropertySource;
  /** Line in the file the value came from. */
  line: number | null;
}

export interface PendingChange {
  /** What applies it: always `restart` today, `reload` once the engine can reload units. */
  needs: string;
  /** The property's apply class, which says how later engine versions will apply it. */
  apply: ApplyClass | null;
  unit: string | null;
  /** What the engine runs until the change applies. */
  effective: unknown;
  /** For a secret: whether the running value is set. */
  effectiveSet: boolean | null;
  /** A held live change: the pending properties it waits for. */
  blockedBy: string[];
}

export interface Property extends ReadValue {
  path: string;
  source: PropertySource | null;
  /** An `api` value already written to the config file. */
  saved: boolean;
  pending: PendingChange | null;
  meta: PropertyMeta | null;
  layers: LayerValue[];
}

export interface PropertiesSnapshot {
  revision: number | null;
  configFile: { path: string | null; exists: boolean | null; changedOnDisk: boolean } | null;
  pending: { reload: string[]; restart: string[] };
  properties: Property[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

const LAYERS = new Set<string>(["default", "image", "file", "cli", "api"]);

export function parseSource(value: unknown): PropertySource | null {
  const raw = str(value);
  if (!raw) return null;
  if (raw === "env" || raw.startsWith("env:")) {
    return { layer: "env", env: raw.slice(4) || null, raw };
  }
  return { layer: LAYERS.has(raw) ? (raw as Layer) : "other", env: null, raw };
}

function parseApply(value: unknown): ApplyClass | null {
  return value === "live" || value === "reload" || value === "restart" ? value : null;
}

function parseApplies(value: unknown): Applies | null {
  return value === "now" || value === "restart" ? value : null;
}

function readValue(record: Record<string, unknown>): ReadValue {
  return {
    value: record.value ?? null,
    set: typeof record.set === "boolean" ? record.set : null,
    keys: Array.isArray(record.keys) ? strings(record.keys) : null,
  };
}

function parseMeta(value: unknown): PropertyMeta | null {
  const meta = asRecord(value);
  if (!meta) return null;
  return {
    type: str(meta.type),
    unit: str(meta.unit),
    default: meta.default ?? null,
    defaultNote: str(meta.default_note),
    env: str(meta.env),
    aliases: strings(meta.aliases),
    apply: parseApply(meta.apply),
    applies: parseApplies(meta.applies),
    effect: str(meta.effect),
    reloadUnit: str(meta.reload_unit),
    secret: meta.secret === true,
    localAccess: meta.local_access === true,
    apiWritable: typeof meta.api_writable === "boolean" ? meta.api_writable : null,
    min: num(meta.min),
    max: num(meta.max),
    values: Array.isArray(meta.values) ? strings(meta.values) : null,
    items: str(meta.items),
    doc: str(meta.doc),
  };
}

/** `layers` as a list of `{source, value}`, or as an object keyed by source. */
function parseLayers(value: unknown): LayerValue[] {
  const items: Array<[unknown, unknown]> = Array.isArray(value)
    ? value.map((item) => [asRecord(item)?.source, item])
    : Object.entries(asRecord(value) ?? {}).map(([key, item]) => [
        key,
        asRecord(item) && "value" in (asRecord(item) ?? {}) ? item : { value: item },
      ]);
  const layers: LayerValue[] = [];
  for (const [tag, item] of items) {
    const source = parseSource(tag);
    const record = asRecord(item);
    if (!source || !record) continue;
    layers.push({ source, ...readValue(record), line: num(record.line) });
  }
  return layers;
}

function parsePending(value: unknown): PendingChange | null {
  const record = asRecord(value);
  const needs = str(record?.needs);
  if (!record || !needs) return null;
  return {
    needs,
    apply: parseApply(record.apply),
    unit: str(record.unit),
    effective: record.effective ?? null,
    effectiveSet: typeof record.effective_set === "boolean" ? record.effective_set : null,
    blockedBy: strings(record.blocked_by),
  };
}

/** Whether the engine says how it applies a change (`meta.applies`, newer engines). */
export function reportsApplies(snapshot: PropertiesSnapshot): boolean {
  return snapshot.properties.some((property) => property.meta?.applies != null);
}

export class PropertiesShapeError extends Error {}

export function parseProperties(body: unknown): PropertiesSnapshot {
  const record = asRecord(body);
  const properties = asRecord(record?.properties);
  if (!record || !properties)
    throw new PropertiesShapeError("Unexpected response from /properties.");
  const configFile = asRecord(record.config_file);
  const pending = asRecord(record.pending);
  const list: Property[] = [];
  for (const [path, item] of Object.entries(properties)) {
    const entry = asRecord(item);
    if (!entry || !path) continue;
    list.push({
      path,
      ...readValue(entry),
      source: parseSource(entry.source),
      saved: entry.saved === true,
      pending: parsePending(entry.pending),
      meta: parseMeta(entry.meta),
      layers: parseLayers(entry.layers),
    });
  }
  return {
    revision: num(record.revision),
    configFile: configFile
      ? {
          path: str(configFile.path),
          exists: typeof configFile.exists === "boolean" ? configFile.exists : null,
          changedOnDisk: configFile.changed_on_disk === true,
        }
      : null,
    pending: { reload: strings(pending?.reload), restart: strings(pending?.restart) },
    properties: list,
  };
}

// ---------------------------------------------------------------------------------------------
// Display

/** How a value cell renders. `kind` picks the treatment; `text` is always readable on its own. */
export interface ValueDisplay {
  kind: "on" | "off" | "secret-set" | "secret-unset" | "unset" | "empty" | "text" | "number";
  text: string;
  /** A unit shown after the number, muted. */
  unit?: string;
  /** Exact value on hover, when `text` rounds it. */
  title?: string;
  /** Addresses, paths and other literal strings. */
  mono?: boolean;
}

const MS_UNITS = new Set(["ms"]);
const SECOND_UNITS = new Set(["s", "secs", "seconds"]);

function unitOf(path: string, unit: string | null): string | null {
  if (unit) return unit;
  if (/(_|^)bytes$/.test(path)) return "bytes";
  if (/_ms$/.test(path)) return "ms";
  if (/_(secs|seconds)$/.test(path)) return "s";
  return null;
}

/** `1500` ms as `1.5 s`, `45000` as `45 s`, `600000` as `10 min`. */
export function formatMs(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return formatSeconds(ms / 1000);
}

export function formatSeconds(seconds: number): string {
  const trim = (value: number) => String(Number(value.toFixed(1)));
  if (seconds < 60) return `${trim(seconds)} s`;
  if (seconds < 3600) return `${trim(seconds / 60)} min`;
  return `${trim(seconds / 3600)} h`;
}

const MONO_TYPES = new Set(["addr", "path", "string"]);

const UNGROUPED_UNITS = new Set(["port"]);

function isMonoType(type: string | null): boolean {
  if (!type) return false;
  return MONO_TYPES.has(type) || type.startsWith("list") || type === "enum";
}

/**
 * Formats a value by type and unit: byte sizes in binary units, durations in the largest fitting
 * unit, booleans as on/off, empty lists as "none", unset optionals as "not set".
 */
export function displayValue(
  read: ReadValue,
  context: { path: string; type?: string | null; unit?: string | null; secret?: boolean },
): ValueDisplay {
  if (context.secret || (read.set !== null && read.value === null)) {
    if (read.set) {
      const keys = read.keys && read.keys.length > 0 ? `: ${read.keys.join(", ")}` : "";
      return { kind: "secret-set", text: `Set${keys}` };
    }
    return { kind: "secret-unset", text: "Not set" };
  }
  const value = read.value;
  if (value === null || value === undefined) return { kind: "unset", text: "not set" };
  if (typeof value === "boolean") return { kind: value ? "on" : "off", text: value ? "on" : "off" };
  if (typeof value === "number") {
    const unit = unitOf(context.path, context.unit ?? null);
    // Ports and other identifiers are not quantities: no thousands separator.
    const exact = unit && UNGROUPED_UNITS.has(unit) ? String(value) : value.toLocaleString("en-US");
    if (unit === "bytes") {
      return value < 1024
        ? { kind: "number", text: `${value} B` }
        : { kind: "number", text: formatBytes(value), title: `${exact} bytes` };
    }
    if (unit && MS_UNITS.has(unit)) {
      return { kind: "number", text: formatMs(value), title: `${exact} ms` };
    }
    if (unit && SECOND_UNITS.has(unit)) {
      return { kind: "number", text: formatSeconds(value), title: `${exact} s` };
    }
    return { kind: "number", text: exact, unit: unit ?? undefined };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return { kind: "empty", text: "none" };
    return {
      kind: "text",
      text: value
        .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
        .join(", "),
      mono: true,
    };
  }
  if (typeof value === "object") {
    const keys = Object.keys(value);
    return keys.length === 0
      ? { kind: "empty", text: "none" }
      : { kind: "text", text: keys.join(", "), mono: true };
  }
  return { kind: "text", text: String(value), mono: isMonoType(context.type ?? null) };
}

/** `new_hls_packagers` as "new HLS packagers". */
export function formatEffect(effect: string): string {
  if (effect === "now") return "immediately";
  const words = humanizeKey(effect);
  return words.charAt(0).toLowerCase() + words.slice(1);
}

/** Source badge text and its tooltip. */
export function sourceLabel(
  source: PropertySource,
  saved = false,
): { text: string; title: string } {
  switch (source.layer) {
    case "default":
      return { text: "default", title: "Built-in default" };
    case "image":
      return { text: "image", title: "Image defaults file (OUTPACE_DEFAULTS_FILE)" };
    case "file":
      return { text: "file", title: "Engine config file" };
    case "env":
      return { text: "env", title: source.env ? `Environment: ${source.env}` : "Environment" };
    case "cli":
      return { text: "cli", title: "Command line (--set)" };
    case "api":
      return {
        text: "api",
        title: saved
          ? "Set through the API and saved to the config file"
          : "Set through the API, not saved",
      };
    default:
      return { text: source.raw, title: source.raw };
  }
}

/** Where a value comes from, as it reads on a row. */
export function sourcePhrase(source: PropertySource): string {
  switch (source.layer) {
    case "default":
      return "Default";
    case "image":
      return "From image defaults";
    case "file":
      return "From config file";
    case "env":
      return "From environment";
    case "cli":
      return "From command line";
    case "api":
      return "From API";
    default:
      return `From ${source.raw}`;
  }
}

// ---------------------------------------------------------------------------------------------
// Rows

/** One setting as Settings renders it, from a property or from the older config summary. */
export interface SettingRow {
  /** Full dotted path, unique. */
  id: string;
  /** Top-level scope (properties) or summary section (fallback). */
  group: string;
  /** Path below the group, for display. */
  name: string;
  value: ValueDisplay;
  source: PropertySource | null;
  saved: boolean;
  /** How this engine version applies a change (`meta.applies`), or null when it does not say. */
  applies: Applies | null;
  /** The planned class, secondary detail: how later engine versions will apply a change. */
  apply: ApplyClass | null;
  /** Effect of a live property, or the unit a reload rebuilds. */
  applyNote: string | null;
  env: string | null;
  aliases: string[];
  doc: string | null;
  defaultText: string | null;
  typeText: string | null;
  flags: string[];
  layers: Array<{ source: PropertySource; value: ValueDisplay; line: number | null }>;
  /** Index of the layer whose value is in effect (the one `source` names), or -1. */
  effectiveLayer: number;
  pending: PendingChange | null;
  /** The property behind the row (null for the fallback), for an editor to start from. */
  property: Property | null;
  /** Lowercase text the filter matches: path, env names and doc. */
  haystack: string;
}

function splitPath(path: string): { group: string; name: string } {
  const dot = path.indexOf(".");
  return dot < 0
    ? { group: path, name: path }
    : { group: path.slice(0, dot), name: path.slice(dot + 1) };
}

function typeText(meta: PropertyMeta): string | null {
  if (!meta.type) return null;
  const values = meta.values?.length ? ` (${meta.values.join(", ")})` : "";
  const unit = meta.unit ? `, ${meta.unit}` : "";
  const range =
    meta.min !== null || meta.max !== null ? `, ${meta.min ?? 0} to ${meta.max ?? "any"}` : "";
  const type = meta.type === "list" && meta.items ? `list of ${meta.items}` : meta.type;
  return `${type}${values}${unit}${range}`;
}

/**
 * The layer in effect is the one the engine names as the source, not simply the last: with a
 * primary env variable and an alias both set, the primary wins although the alias is listed after.
 */
function effectiveLayer(property: Property): number {
  const raw = property.source?.raw;
  const index = raw ? property.layers.findIndex((layer) => layer.source.raw === raw) : -1;
  return index >= 0 ? index : property.layers.length - 1;
}

export function propertyRow(property: Property): SettingRow {
  const { group, name } = splitPath(property.path);
  const meta = property.meta;
  const context = {
    path: property.path,
    type: meta?.type,
    unit: meta?.unit,
    secret: meta?.secret,
  };
  const defaultDisplay =
    meta === null
      ? null
      : meta.default === null && meta.defaultNote
        ? meta.defaultNote
        : meta.secret
          ? null
          : displayValue({ value: meta.default, set: null, keys: null }, context).text;
  const flags: string[] = [];
  if (meta?.secret) flags.push("secret");
  if (meta?.localAccess) flags.push("local access");
  if (meta?.apiWritable === false) flags.push("read-only");
  return {
    id: property.path,
    group,
    name,
    value: displayValue(property, context),
    source: property.source,
    saved: property.saved,
    applies: meta?.applies ?? null,
    apply: meta?.apply ?? null,
    applyNote:
      meta?.apply === "live" && meta.effect
        ? formatEffect(meta.effect)
        : meta?.apply === "reload" && meta.reloadUnit
          ? `${humanizeKey(meta.reloadUnit).toLowerCase()} unit`
          : null,
    env: meta?.env ?? (property.source?.layer === "env" ? property.source.env : null),
    aliases: meta?.aliases ?? [],
    doc: meta?.doc ?? null,
    defaultText: defaultDisplay,
    typeText: meta ? typeText(meta) : null,
    flags,
    layers: property.layers.map((layer) => ({
      source: layer.source,
      value: displayValue(layer, context),
      line: layer.line,
    })),
    effectiveLayer: effectiveLayer(property),
    pending: property.pending,
    property,
    haystack: [property.path, meta?.env, ...(meta?.aliases ?? []), meta?.doc]
      .filter(Boolean)
      .join(" ")
      .toLowerCase(),
  };
}

function fallbackRow(group: string, key: string, value: ConfigValue): SettingRow {
  const path = `${group}.${key}`;
  return {
    id: path,
    group,
    name: key,
    value: displayValue({ value, set: null, keys: null }, { path: key }),
    source: null,
    saved: false,
    applies: null,
    apply: null,
    applyNote: null,
    env: null,
    aliases: [],
    doc: null,
    defaultText: null,
    typeText: null,
    flags: [],
    layers: [],
    effectiveLayer: -1,
    pending: null,
    property: null,
    haystack: path.toLowerCase(),
  };
}

/** Rows from an older engine's `GET /engine` config summary: listen addresses, then sections. */
export function summaryRows(summary: EngineSummary): SettingRow[] {
  const rows: SettingRow[] = [];
  for (const [key, value] of Object.entries(summary.listen ?? {})) {
    rows.push(fallbackRow("listen", key, value));
  }
  for (const group of summary.config) {
    for (const [key, value] of group.entries) rows.push(fallbackRow(group.section, key, value));
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------
// Groups and filtering

const GROUP_LABELS: Record<string, string> = {
  engine: "Engine",
  http: "HTTP API",
  compat: "Compatibility",
  identity: "Identity",
  stream: "Streams",
  peer: "Peers",
  store: "Storage",
  discovery: "Discovery",
  relay: "Resolver relay",
  broadcast: "Broadcasting",
  support: "Support sources",
  cast: "Casting",
  tvbus: "TVBus (experimental)",
  proxy: "Proxy",
  private: "Private mode",
  diagnostics: "Diagnostics",
  listen: "Listen",
};

export function groupLabel(group: string): string {
  return GROUP_LABELS[group] ?? humanizeKey(group);
}

export interface RowGroup {
  id: string;
  label: string;
  rows: SettingRow[];
}

/** Groups rows by scope, in the order the engine lists them. */
export function groupRows(rows: SettingRow[]): RowGroup[] {
  const groups = new Map<string, SettingRow[]>();
  for (const row of rows) {
    const list = groups.get(row.group);
    if (list) list.push(row);
    else groups.set(row.group, [row]);
  }
  return [...groups].map(([id, list]) => ({ id, label: groupLabel(id), rows: list }));
}

/** Whether a row was set anywhere above the built-in defaults. */
export function isChanged(row: SettingRow): boolean {
  return row.source !== null && row.source.layer !== "default";
}

/** Every whitespace-separated term must appear in the path, env names or doc. */
export function matchesFilter(row: SettingRow, query: string, changedOnly = false): boolean {
  if (changedOnly && !isChanged(row)) return false;
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return terms.every((term) => row.haystack.includes(term));
}
