/**
 * Synthetic `GET /api/geoip` answers. Mock peers use documentation addresses (RFC 5737), which
 * the real server never resolves, so the mock assigns made-up countries by the last octet.
 */
const CODES = ["DE", "ES", "BR", "JP", "US", "FR", "GB", "NL"];

export function mockGeoip(url: string) {
  const query = new URL(url, "http://mock").searchParams.getAll("ip").join(",");
  const countries: Record<string, string | null> = {};
  for (const address of query.split(",").filter(Boolean)) {
    const last = /\.(\d{1,3})$/.exec(address);
    countries[address] = last ? (CODES[Number(last[1]) % CODES.length] ?? null) : null;
  }
  return { countries };
}
