/**
 * Peer countries from the dashboard server's local database (`GET /api/geoip`). Lookups are
 * cached per address for the page's lifetime, and only addresses not seen before are asked
 * for, so the 2-second peer polls do not repeat them.
 */
import { useQuery } from "@tanstack/react-query";

/** The server's per-request limit. */
export const GEOIP_BATCH = 256;

/** Address -> uppercase country code, or null when unknown, private or reserved. */
const known = new Map<string, string | null>();
/** Set once the server says it has no database, so nothing is asked again. */
let unavailable = false;

/** For tests. */
export function resetGeoip() {
  known.clear();
  unavailable = false;
}

/** The host part of `ip`, `ip:port` or `[ipv6]:port`. */
export function hostOf(address: string): string {
  const bracket = /^\[([^\]]+)\](?::\d+)?$/.exec(address);
  if (bracket) return bracket[1] ?? address;
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/.exec(address);
  return v4?.[1] ?? address;
}

export class GeoipUnavailable extends Error {}

/** Asks the server for `hosts` and records every answer. */
export async function fetchCountries(hosts: string[], signal?: AbortSignal) {
  const query = encodeURIComponent(hosts.join(","));
  const response = await fetch(`/api/geoip?ip=${query}`, { signal });
  if (response.status === 503) {
    unavailable = true;
    throw new GeoipUnavailable("country lookups are unavailable");
  }
  if (!response.ok) throw new Error(`geoip lookup failed (${response.status})`);
  const body = (await response.json()) as { countries?: Record<string, unknown> };
  for (const host of hosts) {
    const code = body.countries?.[host];
    known.set(host, typeof code === "string" && /^[A-Z]{2}$/.test(code) ? code : null);
  }
  return hosts.length;
}

export interface CountryLookup {
  /** The country code for a peer address; null when unknown or not looked up yet. */
  countryOf: (address: string | null) => string | null;
  /** True once any address has a country, which is when the attribution shows. */
  any: boolean;
}

/** Looks up the countries of `addresses` (nulls are hidden addresses and are skipped). */
export function useCountries(addresses: readonly (string | null)[]): CountryLookup {
  const hosts = [...new Set(addresses.filter((a): a is string => a !== null).map(hostOf))];
  const missing = unavailable ? [] : hosts.filter((host) => !known.has(host)).sort();
  const batch = missing.slice(0, GEOIP_BATCH);
  // The query result is only a re-render signal; answers live in `known`.
  useQuery({
    queryKey: ["geoip", batch],
    queryFn: ({ signal }) => fetchCountries(batch, signal),
    enabled: batch.length > 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  return {
    countryOf: (address) => (address === null ? null : (known.get(hostOf(address)) ?? null)),
    any: hosts.some((host) => typeof known.get(host) === "string"),
  };
}
