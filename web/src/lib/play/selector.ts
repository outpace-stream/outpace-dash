/**
 * Turns what a viewer pastes (a content id, an `acestream://` link, a magnet link, an infohash, a
 * key name or a `tvbus://` link) into the engine's network and native stream selector for
 * `/streams/{network}/{selector}`.
 *
 * Engine rules (outpace-engine `docs/native-api.md`): a bare 40-hex id is a content id, `cid:` is
 * its explicit alias, `ih:` selects a swarm by infohash, and `key:<public key>~<label>` is a key
 * name. Hex is lowercased; there is no fallback from content id to infohash. A TVBus id is the
 * base58 text after `tvbus://`, and its case matters.
 */

/** The built-in provider network. */
export const DEFAULT_NETWORK = "ace";
/** The experimental TVBus network, which an engine serves only with `tvbus.enabled` on. */
export const TVBUS_NETWORK = "tvbus";

export type SelectorKind = "content-id" | "infohash" | "key" | "tvbus";

export interface ParsedSelector {
  ok: true;
  /** The provider network the selector belongs to. */
  network: string;
  /** Native selector, for example `cid:<hex>`, `ih:<hex>`, `key:<hex>~label` or a TVBus id. */
  selector: string;
  kind: SelectorKind;
  /** The input was a bare 40-hex value, which the engine reads as a content id. */
  bareHex: boolean;
}

export interface SelectorError {
  ok: false;
  message: string;
}

export type SelectorResult = ParsedSelector | SelectorError;

const HEX40 = /^[0-9a-fA-F]{40}$/;
const HEX64 = /^[0-9a-fA-F]{64}$/;
const BASE32_32 = /^[A-Za-z2-7]{32}$/;
/** Key name labels: lowercase, as the engine refuses rather than folds uppercase. */
const KEY_LABEL = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const TVBUS_SCHEME = "tvbus://";
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
/** Longest TVBus address the engine reads, scheme included. */
const MAX_TVBUS_ADDRESS = 512;

function fail(message: string): SelectorError {
  return { ok: false, message };
}

function hexSelector(prefix: "cid" | "ih", hex: string, bareHex = false): SelectorResult {
  if (!HEX40.test(hex)) {
    return fail(
      prefix === "cid"
        ? "A content id is 40 hexadecimal characters."
        : "An infohash is 40 hexadecimal characters.",
    );
  }
  return {
    ok: true,
    network: DEFAULT_NETWORK,
    selector: `${prefix}:${hex.toLowerCase()}`,
    kind: prefix === "cid" ? "content-id" : "infohash",
    bareHex,
  };
}

/** RFC 4648 base32 (as used by BitTorrent v1 magnets) to lowercase hex. */
export function base32ToHex(value: string): string | null {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let buffer = 0;
  let hex = "";
  for (const char of value.toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index < 0) return null;
    buffer = (buffer << 5) | index;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      hex += ((buffer >> bits) & 0xff).toString(16).padStart(2, "0");
    }
    buffer &= (1 << bits) - 1;
  }
  return hex;
}

function parseKey(rest: string): SelectorResult {
  // `key:<public key>[/<label>]`, with the label separator written `/`, `~` or `%2F`.
  const normalized = rest.replace(/%2f/i, "/").replace("~", "/");
  const [publicKey = "", label, extra] = normalized.split("/");
  if (!HEX64.test(publicKey)) {
    return fail("A key name starts with a 64-character hexadecimal public key.");
  }
  if (extra !== undefined) return fail("A key name has at most one label.");
  if (label !== undefined) {
    if (label !== label.toLowerCase()) return fail("Key name labels are lowercase.");
    if (!KEY_LABEL.test(label)) {
      return fail("A key name label uses lowercase letters, digits, '.', '_' and '-'.");
    }
  }
  const key = publicKey.toLowerCase();
  return {
    ok: true,
    network: DEFAULT_NETWORK,
    selector: label === undefined ? `key:${key}` : `key:${key}~${label}`,
    kind: "key",
    bareHex: false,
  };
}

function parseMagnet(input: string): SelectorResult {
  const query = input.slice(input.indexOf("?") + 1);
  const params = new URLSearchParams(query);
  const topics = params.getAll("xt");
  for (const topic of topics) {
    const match = /^urn:btih:(.+)$/i.exec(topic);
    if (!match?.[1]) continue;
    const hash = match[1];
    if (HEX40.test(hash)) return hexSelector("ih", hash);
    if (BASE32_32.test(hash)) {
      const hex = base32ToHex(hash);
      if (hex) return hexSelector("ih", hex);
    }
    return fail("The magnet link's infohash is not 40 hex or 32 base32 characters.");
  }
  if (topics.some((topic) => /^urn:btmh:/i.test(topic))) {
    return fail("BitTorrent v2 magnet links are not supported.");
  }
  return fail("The magnet link has no BitTorrent infohash (xt=urn:btih:...).");
}

function parseAcestream(input: string): SelectorResult {
  const rest = input.replace(/^acestream:(\/\/)?/i, "");
  if (rest.startsWith("?")) {
    const params = new URLSearchParams(rest.slice(1));
    const contentId = params.get("content_id") ?? params.get("id");
    if (contentId) return hexSelector("cid", contentId);
    const infohash = params.get("infohash");
    if (infohash) return hexSelector("ih", infohash);
    return fail("The acestream: link has no content_id or infohash.");
  }
  const id = rest.replace(/\/+$/, "");
  if (id === "") return fail("The acestream:// link has no content id.");
  return HEX40.test(id) ? hexSelector("cid", id) : parseSelector(id);
}

function parseTvbus(input: string): SelectorResult {
  const id = input.slice(TVBUS_SCHEME.length);
  if (id === "") return fail("The tvbus:// link has no channel id.");
  if (input.length > MAX_TVBUS_ADDRESS) {
    return fail(`A tvbus:// link has at most ${MAX_TVBUS_ADDRESS} characters.`);
  }
  if (!BASE58.test(id)) {
    return fail("A TVBus id has only letters and digits, without 0, O, I or l.");
  }
  return { ok: true, network: TVBUS_NETWORK, selector: id, kind: "tvbus", bareHex: false };
}

/**
 * Parses one pasted value. `asInfohash` reads a bare 40-hex value as an infohash instead of a
 * content id (the engine itself always reads bare hex as a content id).
 */
export function parseSelector(raw: string, options: { asInfohash?: boolean } = {}): SelectorResult {
  const input = raw.trim();
  if (input === "") {
    return fail("Enter a content id, acestream:// or tvbus:// link, magnet link or infohash.");
  }
  if (/\s/.test(input)) return fail("Paste a single id or link, without spaces.");
  const lower = input.toLowerCase();
  if (lower.startsWith("acestream:")) return parseAcestream(input);
  if (lower.startsWith(TVBUS_SCHEME)) return parseTvbus(input);
  if (lower.startsWith("magnet:")) return parseMagnet(input);
  if (lower.startsWith("cid:")) return hexSelector("cid", input.slice(4));
  if (lower.startsWith("ih:")) return hexSelector("ih", input.slice(3));
  if (lower.startsWith("key:")) return parseKey(input.slice(4));
  if (HEX40.test(input)) {
    return options.asInfohash ? hexSelector("ih", input) : hexSelector("cid", input, true);
  }
  if (/^[0-9a-fA-F]+$/.test(input)) {
    return fail(`Ids are 40 hexadecimal characters; this one has ${input.length}.`);
  }
  return fail(
    "Not a content id, acestream:// or tvbus:// link, magnet link, infohash or key name.",
  );
}

/** Whether the raw input is a bare 40-hex value (content id or infohash, ambiguous). */
export function isBareHex(raw: string): boolean {
  return HEX40.test(raw.trim());
}

export function describeKind(kind: SelectorKind): string {
  switch (kind) {
    case "content-id":
      return "Content id";
    case "infohash":
      return "Infohash";
    case "key":
      return "Key name";
    case "tvbus":
      return "TVBus channel (experimental)";
  }
}
