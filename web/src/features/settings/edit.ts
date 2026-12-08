import type { PropertiesSnapshot, Property, PropertyMeta, SettingRow } from "./model";
import { displayValue } from "./model";

/**
 * Editing engine properties (engine design sections 3.4, 4.3 and 4.4): the draft a row holds
 * while it is edited, client-side checks from the registry metadata, the single
 * `PATCH /properties` body a batch becomes, and the answers of `PATCH /properties` and
 * `POST /properties/save`. Pure functions only; the page keeps the state.
 */

/** Which control edits a property, from its registry type. */
export type EditorKind = "bool" | "uint" | "enum" | "list" | "map" | "text";

/** What a control holds while editing: a switch, the text of an input, or list items. */
export type EditorInput = boolean | string | string[];

/** A row's pending edit: a new value for the API layer, or removing the API layer's value. */
export type Draft = { op: "set"; input: EditorInput } | { op: "unset" };

export type Drafts = ReadonlyMap<string, Draft>;

export function editorKind(meta: PropertyMeta | null): EditorKind {
  switch (meta?.type) {
    case "bool":
      return "bool";
    case "uint":
      return "uint";
    case "enum":
      return meta.values && meta.values.length > 0 ? "enum" : "text";
    case "list":
      return "list";
    case "map":
      return "map";
    default:
      return "text";
  }
}

/**
 * Whether a row can be edited: only a property with registry metadata that the engine does not
 * mark `api_writable: false`. Rows from an older engine's config summary never are.
 */
export function canEdit(row: SettingRow): boolean {
  const meta = row.property?.meta;
  return !!meta && meta.apiWritable !== false;
}

export function isSecret(property: Property | null): boolean {
  return property?.meta?.secret === true;
}

/** Whether the API layer holds a value that a reset (`unset`) would remove. */
export function hasApiValue(property: Property): boolean {
  return property.source?.layer === "api" || property.layers.some((l) => l.source.layer === "api");
}

/** The control's starting state: the configured value, or nothing for a secret (write-only). */
export function initialInput(property: Property): EditorInput {
  const kind = editorKind(property.meta);
  const secret = isSecret(property);
  const value = secret ? null : property.value;
  switch (kind) {
    case "bool":
      return value === true;
    case "uint":
      return typeof value === "number" ? String(value) : "";
    case "list":
      return Array.isArray(value) && value.length > 0 ? value.map((item) => String(item)) : [""];
    case "map":
      return value && typeof value === "object" ? JSON.stringify(value, null, 2) : "";
    default:
      return typeof value === "string" ? value : "";
  }
}

export type Parsed = { ok: true; value: unknown } | { ok: false; error: string };

const MAX_UINT = Number.MAX_SAFE_INTEGER;

/**
 * Checks a control's state against the registry metadata and turns it into the typed JSON value
 * the engine expects (numbers as numbers, lists as arrays of strings, maps as objects). The
 * engine runs the full startup checks; this only catches what the metadata allows.
 */
export function parseInput(meta: PropertyMeta | null, input: EditorInput): Parsed {
  const kind = editorKind(meta);
  switch (kind) {
    case "bool":
      return { ok: true, value: input === true };
    case "uint": {
      const text = String(input).trim();
      if (!/^\d+$/.test(text)) return { ok: false, error: "Enter a whole number, 0 or more." };
      const value = Number(text);
      if (!Number.isSafeInteger(value) || value > MAX_UINT) {
        return { ok: false, error: "This number is too large." };
      }
      if (meta?.min !== null && meta?.min !== undefined && value < meta.min) {
        return { ok: false, error: `The minimum is ${meta.min}.` };
      }
      if (meta?.max !== null && meta?.max !== undefined && value > meta.max) {
        return { ok: false, error: `The maximum is ${meta.max}.` };
      }
      return { ok: true, value };
    }
    case "enum": {
      const text = String(input);
      if (!meta?.values?.includes(text)) {
        return { ok: false, error: `Choose one of: ${meta?.values?.join(", ")}.` };
      }
      return { ok: true, value: text };
    }
    case "list": {
      const items = (Array.isArray(input) ? input : [String(input)])
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      // The engine refuses an empty list: falling back to the next layer is a reset.
      if (items.length === 0) {
        return { ok: false, error: "Add at least one item, or reset to the next layer." };
      }
      return { ok: true, value: items };
    }
    case "map": {
      const text = String(input).trim();
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        return { ok: false, error: 'Enter a JSON object, such as {"name": "value"}.' };
      }
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return { ok: false, error: 'Enter a JSON object, such as {"name": "value"}.' };
      }
      return { ok: true, value };
    }
    default: {
      const text = String(input);
      const literal = meta?.type === "addr" || meta?.type === "path";
      return { ok: true, value: literal ? text.trim() : text };
    }
  }
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Whether a draft changes nothing: a value equal to the configured one, or a reset with no API
 * value to remove. A secret's new value always counts (the engine never reports it unchanged),
 * but an empty one is not a change yet.
 */
export function isNoop(property: Property, draft: Draft): boolean {
  if (draft.op === "unset") return !hasApiValue(property);
  if (isSecret(property)) {
    const input = draft.input;
    return Array.isArray(input) ? input.every((item) => item.trim() === "") : input === "";
  }
  const parsed = parseInput(property.meta, draft.input);
  return parsed.ok && sameJson(parsed.value, property.value);
}

export interface PatchBody {
  set?: Record<string, unknown>;
  unset?: string[];
  if_revision?: number;
}

export interface BuiltPatch {
  body: PatchBody;
  /** Paths whose drafts are part of the request. */
  paths: string[];
  /** Client-side errors; the request is not sent while there are any. */
  errors: Map<string, string>;
}

/** One `PATCH /properties` for every draft that changes something, guarded by the base revision. */
export function buildPatch(
  drafts: Drafts,
  properties: ReadonlyMap<string, Property>,
  baseRevision: number | null,
): BuiltPatch {
  const set: Record<string, unknown> = {};
  const unset: string[] = [];
  const paths: string[] = [];
  const errors = new Map<string, string>();
  for (const [path, draft] of drafts) {
    const property = properties.get(path);
    if (!property || isNoop(property, draft)) continue;
    paths.push(path);
    if (draft.op === "unset") {
      unset.push(path);
      continue;
    }
    const parsed = parseInput(property.meta, draft.input);
    if (parsed.ok) set[path] = parsed.value;
    else errors.set(path, parsed.error);
  }
  const body: PatchBody = {};
  if (Object.keys(set).length > 0) body.set = set;
  if (unset.length > 0) body.unset = unset;
  if (baseRevision !== null) body.if_revision = baseRevision;
  return { body, paths, errors };
}

/** Paths with a draft that changes something. */
export function changedPaths(drafts: Drafts, properties: ReadonlyMap<string, Property>): string[] {
  const paths: string[] = [];
  for (const [path, draft] of drafts) {
    const property = properties.get(path);
    if (property && !isNoop(property, draft)) paths.push(path);
  }
  return paths;
}

// ---------------------------------------------------------------------------------------------
// Answers

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map(asRecord).filter((item): item is Record<string, unknown> => item !== null)
    : [];
}

export interface PatchOutcome {
  revision: number | null;
  /** Applied while the engine runs. */
  applied: Array<{ path: string; apply: string | null; effect: string | null }>;
  /** Kept, but not running yet. */
  pending: Array<{ path: string; needs: string; apply: string | null; blockedBy: string[] }>;
  unchanged: string[];
}

/** The `200` answer of `PATCH /properties`. */
export function parsePatchOutcome(body: unknown): PatchOutcome {
  const record = asRecord(body);
  return {
    revision: typeof record?.revision === "number" ? record.revision : null,
    applied: records(record?.applied).flatMap((item) => {
      const path = str(item.path);
      return path ? [{ path, apply: str(item.apply), effect: str(item.effect) }] : [];
    }),
    pending: records(record?.pending).flatMap((item) => {
      const path = str(item.path);
      return path
        ? [
            {
              path,
              needs: str(item.needs) ?? "restart",
              apply: str(item.apply),
              blockedBy: strings(item.blocked_by),
            },
          ]
        : [];
    }),
    unchanged: strings(record?.unchanged),
  };
}

/** One entry of an error's `errors` list: `{path, code, message}`, `paths` for a cross-field rule. */
export interface FieldError {
  paths: string[];
  code: string | null;
  message: string;
}

const FIELD_CODE_TEXT: Record<string, string> = {
  unknown_property: "The engine does not know this property.",
  invalid_path: "Not a property name.",
  invalid_type: "The engine expects a different type.",
  invalid_value: "The engine refused this value.",
};

/** The `errors` list of a `400`, `404` or `422` answer. */
export function parseFieldErrors(body: unknown): FieldError[] {
  const error = asRecord(asRecord(body)?.error);
  return records(error?.errors).map((item) => {
    const paths = [str(item.path), ...strings(item.paths)].filter(
      (path, index, list): path is string => path !== null && list.indexOf(path) === index,
    );
    const code = str(item.code);
    const message = str(item.message);
    return {
      paths,
      code,
      message: message
        ? message.charAt(0).toUpperCase() + message.slice(1)
        : ((code && FIELD_CODE_TEXT[code]) ?? "The engine refused this value."),
    };
  });
}

/** Messages per path, for showing next to each row. A cross-field error is shown on every path. */
export function errorsByPath(errors: FieldError[]): Map<string, string[]> {
  const byPath = new Map<string, string[]>();
  for (const error of errors) {
    for (const path of error.paths) {
      const list = byPath.get(path);
      if (list) list.push(error.message);
      else byPath.set(path, [error.message]);
    }
  }
  return byPath;
}

/** The current revision a `409 revision_conflict` reports. */
export function conflictRevision(body: unknown): number | null {
  const error = asRecord(asRecord(body)?.error);
  return error?.code === "revision_conflict" && typeof error.revision === "number"
    ? error.revision
    : null;
}

/** A property whose value, source or pending state differs between two reads. */
export interface PropertyChange {
  path: string;
  before: string;
  after: string;
}

function valueText(property: Property | undefined): string {
  if (!property) return "absent";
  const display = displayValue(property, {
    path: property.path,
    type: property.meta?.type,
    unit: property.meta?.unit,
    secret: property.meta?.secret,
  });
  const source = property.source ? ` (${property.source.raw})` : "";
  const pending = property.pending ? ", pending" : "";
  return `${display.text}${source}${pending}`;
}

function fingerprint(property: Property): string {
  return JSON.stringify([
    property.value,
    property.set,
    property.keys,
    property.source?.raw ?? null,
    property.pending ? [property.pending.needs, property.pending.effective] : null,
  ]);
}

/** What another writer changed between `before` and `after`, in the engine's order. */
export function diffSnapshots(
  before: PropertiesSnapshot,
  after: PropertiesSnapshot,
): PropertyChange[] {
  const old = new Map(before.properties.map((property) => [property.path, property]));
  const changes: PropertyChange[] = [];
  for (const property of after.properties) {
    const previous = old.get(property.path);
    if (previous && fingerprint(previous) === fingerprint(property)) continue;
    changes.push({ path: property.path, before: valueText(previous), after: valueText(property) });
  }
  return changes;
}

// ---------------------------------------------------------------------------------------------
// Save

export interface SaveOutcome {
  path: string | null;
  written: string[];
  removed: string[];
  skipped: Array<{ path: string; reason: string | null }>;
  /** Written, but env or `--set` still wins after a restart. */
  shadowed: Array<{ path: string; by: string | null }>;
}

/** The answer of `POST /properties/save`, or `null` when the body has none of its lists. */
export function parseSaveOutcome(body: unknown): SaveOutcome | null {
  const record = asRecord(body);
  if (!record || !("written" in record || "removed" in record || "shadowed" in record)) {
    return null;
  }
  return {
    path: str(record.path),
    written: strings(record.written),
    removed: strings(record.removed),
    skipped: records(record.skipped).flatMap((item) => {
      const path = str(item.path);
      return path ? [{ path, reason: str(item.reason) }] : [];
    }),
    shadowed: records(record.shadowed).flatMap((item) => {
      const path = str(item.path);
      return path ? [{ path, by: str(item.by) }] : [];
    }),
  };
}

const SKIP_REASONS: Record<string, string> = {
  secret_from_env: "a secret from the environment is never written",
  secret_from_cli: "a secret from the command line is never written",
  secret_from_image: "a secret from the image defaults file is never written",
  not_representable: "the config file cannot hold this value (an integer above 2^63 - 1)",
};

export function skipReason(reason: string | null): string {
  return (reason && SKIP_REASONS[reason]) ?? reason?.replaceAll("_", " ") ?? "skipped";
}

/** `env:OUTPACE_BIND` as "the environment (OUTPACE_BIND)", `cli` as "--set". */
export function shadowSource(by: string | null): string {
  if (!by) return "a higher layer";
  if (by.startsWith("env:")) return `the environment (${by.slice(4)})`;
  if (by === "env") return "the environment";
  if (by === "cli") return "--set on the command line";
  return by;
}
