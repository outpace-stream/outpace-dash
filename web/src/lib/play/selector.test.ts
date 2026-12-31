import { describe, expect, it } from "vitest";

import { base32ToHex, isBareHex, parseSelector } from "@/lib/play/selector";

// Synthetic placeholder ids only (see AGENTS.md, identifier hygiene).
const ID = "0123456789abcdef0123456789abcdef01234567";
const KEY = "0123456789abcdef".repeat(4);
const TVBUS = "12R813tVL89596Gs7ZZzu69PJGfA1ayFy9S9nbRBXKtr5iJpZGo";

function hexToBase32(hex: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let buffer = 0;
  let out = "";
  for (let i = 0; i < hex.length; i += 2) {
    buffer = (buffer << 8) | Number.parseInt(hex.slice(i, i + 2), 16);
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet[(buffer >> bits) & 31];
    }
    buffer &= (1 << bits) - 1;
  }
  return out;
}

function selectorOf(input: string, options?: { asInfohash?: boolean }) {
  const result = parseSelector(input, options);
  if (!result.ok) throw new Error(`expected ok for ${input}: ${result.message}`);
  return result;
}

function errorOf(input: string) {
  const result = parseSelector(input);
  if (result.ok) throw new Error(`expected an error for ${input}`);
  return result.message;
}

describe("parseSelector", () => {
  it("reads a bare 40-hex value as a content id, lowercased", () => {
    expect(selectorOf(ID)).toEqual({
      ok: true,
      network: "ace",
      selector: `cid:${ID}`,
      kind: "content-id",
      bareHex: true,
    });
    expect(selectorOf(`  ${ID.toUpperCase()}\n`).selector).toBe(`cid:${ID}`);
  });

  it("reads a bare 40-hex value as an infohash when asked", () => {
    expect(selectorOf(ID, { asInfohash: true })).toMatchObject({
      selector: `ih:${ID}`,
      kind: "infohash",
    });
  });

  it("keeps explicit cid: and ih: selectors", () => {
    expect(selectorOf(`cid:${ID}`)).toMatchObject({ selector: `cid:${ID}`, bareHex: false });
    expect(selectorOf(`IH:${ID.toUpperCase()}`)).toMatchObject({
      selector: `ih:${ID}`,
      kind: "infohash",
    });
    expect(errorOf("cid:0123")).toMatch(/40 hexadecimal/);
    expect(errorOf("ih:xyz")).toMatch(/infohash is 40/);
  });

  it("accepts acestream:// links and their query form", () => {
    expect(selectorOf(`acestream://${ID}`).selector).toBe(`cid:${ID}`);
    expect(selectorOf(`acestream://${ID}/`).selector).toBe(`cid:${ID}`);
    expect(selectorOf(`ACESTREAM://${ID.toUpperCase()}`).selector).toBe(`cid:${ID}`);
    expect(selectorOf(`acestream:?content_id=${ID}`).selector).toBe(`cid:${ID}`);
    expect(selectorOf(`acestream:?infohash=${ID}`).selector).toBe(`ih:${ID}`);
    expect(errorOf("acestream://")).toMatch(/no content id/);
    expect(errorOf("acestream:?foo=bar")).toMatch(/no content_id or infohash/);
  });

  it("reduces magnet links to their infohash, hex or base32", () => {
    expect(selectorOf(`magnet:?xt=urn:btih:${ID}&dn=Synthetic`).selector).toBe(`ih:${ID}`);
    expect(selectorOf(`magnet:?dn=x&xt=urn:btih:${hexToBase32(ID)}`).selector).toBe(`ih:${ID}`);
    expect(selectorOf(`magnet:?xt=urn:btih:${hexToBase32(ID).toLowerCase()}`).selector).toBe(
      `ih:${ID}`,
    );
    expect(errorOf("magnet:?xt=urn:btmh:1220abcd")).toMatch(/v2/);
    expect(errorOf("magnet:?dn=nothing")).toMatch(/no BitTorrent infohash/);
    expect(errorOf("magnet:?xt=urn:btih:abc")).toMatch(/40 hex or 32 base32/);
  });

  it("normalizes key names to the ~ form", () => {
    expect(selectorOf(`key:${KEY}`)).toMatchObject({ selector: `key:${KEY}`, kind: "key" });
    expect(selectorOf(`key:${KEY.toUpperCase()}/my-channel`).selector).toBe(
      `key:${KEY}~my-channel`,
    );
    expect(selectorOf(`key:${KEY}~my-channel`).selector).toBe(`key:${KEY}~my-channel`);
    expect(selectorOf(`key:${KEY}%2Fmy-channel`).selector).toBe(`key:${KEY}~my-channel`);
    expect(errorOf(`key:${KEY}/My-Channel`)).toMatch(/lowercase/);
    expect(errorOf(`key:${KEY}/a/b`)).toMatch(/at most one label/);
    expect(errorOf("key:0123")).toMatch(/64-character/);
  });

  it("reads tvbus:// links, keeping the id's case and naming the network", () => {
    for (const scheme of ["tvbus", "TVBUS", "TvBus"]) {
      expect(selectorOf(`  ${scheme}://${TVBUS}\n`, { asInfohash: true })).toEqual({
        ok: true,
        network: "tvbus",
        selector: TVBUS,
        kind: "tvbus",
        bareHex: false,
      });
    }
    // Hex is base58 too when it has no zero: a TVBus id never becomes a cid: or ih: selector.
    const hexLike = "A".repeat(40);
    expect(selectorOf(`tvbus://${hexLike}`)).toMatchObject({ network: "tvbus", selector: hexLike });
    // The other kinds stay on the default network.
    for (const input of [ID, `ih:${ID}`, `magnet:?xt=urn:btih:${ID}`, `key:${KEY}`]) {
      expect(selectorOf(input).network).toBe("ace");
    }
  });

  it("explains bad tvbus:// links", () => {
    expect(errorOf("tvbus://")).toMatch(/no channel id/);
    expect(errorOf(`tvbus://${TVBUS} x`)).toMatch(/without spaces/);
    for (const bad of ["0", "O", "I", "l", "/", ".ts", "?a=1", "é"]) {
      expect(errorOf(`tvbus://${TVBUS}${bad}`), bad).toMatch(/without 0, O, I or l/);
    }
    // 512 characters with the scheme, as the engine counts them.
    expect(selectorOf(`tvbus://${"1".repeat(504)}`).selector).toHaveLength(504);
    expect(errorOf(`tvbus://${"1".repeat(505)}`)).toMatch(/at most 512/);
    // Without the scheme it could be anything.
    expect(errorOf(TVBUS)).toMatch(/tvbus:\/\/ link/);
  });

  it("explains other inputs", () => {
    expect(errorOf("")).toMatch(/Enter a content id/);
    expect(errorOf("0123abc")).toMatch(/has 7/);
    expect(errorOf("hello world")).toMatch(/without spaces/);
    expect(errorOf("https://example.invalid/x")).toMatch(/Not a content id/);
  });
});

describe("helpers", () => {
  it("decodes base32", () => {
    expect(base32ToHex(hexToBase32(ID))).toBe(ID);
    expect(base32ToHex("!")).toBeNull();
  });

  it("detects bare hex", () => {
    expect(isBareHex(` ${ID} `)).toBe(true);
    expect(isBareHex(`cid:${ID}`)).toBe(false);
  });
});
