/**
 * Which address the dashboard puts in the links it hands out (Open in VLC, Copy URL, the M3U).
 * The engine can usually be reached at several: its network adapters, the dashboard's own proxy,
 * a VPN or NAT address. The viewer picks one per engine; the choice is kept in this browser for
 * the address the dashboard is open at, so home and remote use do not overwrite each other.
 */
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useSyncExternalStore } from "react";

import type { Engine } from "@/lib/engines";
import { proxyUrl } from "@/lib/play/api";
import { readPreference, writePreference } from "@/lib/storage";

export type AddressKind =
  | "configured"
  | "adapter"
  | "dashboard"
  | "localhost"
  | "internet"
  | "custom";

export interface Address {
  /** Start of the links, without a trailing slash. Unique within an engine's list. */
  base: string;
  kind: AddressKind;
  label: string;
  note?: string;
}

/** What `GET /engine` says about where its HTTP API can be reached. */
export interface EngineNetwork {
  port: number | null;
  /** Whether the API accepts only connections from the engine's own machine. */
  loopbackOnly: boolean;
  /** Whether it also answers on loopback. */
  loopback: boolean;
  adapters: { name: string; address: string; prefixLength: number; port: number }[];
  /** The public IP its peers or router see, null when unknown or hidden behind a proxy. */
  publicIp: string | null;
  /** The engine accepts `base_url`, added together with `http_addresses`. */
  baseUrl: boolean;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

export function parseEngineNetwork(body: unknown): EngineNetwork {
  const raw = record(body);
  const listen = text(record(record(raw.config).listen).http) ?? "";
  const match = /^(.*):(\d+)$/.exec(listen);
  const host = match?.[1] ?? "";
  const loopbackOnly = /^(127\.|\[::1\]|localhost$)/.test(host);
  const network = record(raw.network);
  const inbound = record(network.inbound);
  const entries = Array.isArray(raw.http_addresses) ? raw.http_addresses.map(record) : [];
  return {
    port: match ? Number(match[2]) : null,
    loopbackOnly,
    loopback: loopbackOnly || host === "0.0.0.0" || host === "[::]",
    adapters: entries.flatMap((entry) => {
      const address = text(entry.address);
      if (!address || typeof entry.port !== "number") return [];
      return [
        {
          name: text(entry.interface) ?? "adapter",
          address,
          prefixLength: typeof entry.prefix_length === "number" ? entry.prefix_length : 0,
          port: entry.port,
        },
      ];
    }),
    publicIp:
      inbound.advertised === false
        ? null
        : (text(inbound.observed_ip) ?? text(record(network.port_mapping).external_ip)),
    baseUrl: Array.isArray(raw.http_addresses),
  };
}

function ipv4(host: string): number | null {
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)?.slice(1).map(Number);
  if (!parts || parts.some((part) => part > 255)) return null;
  return parts.reduce((value, part) => value * 256 + part, 0);
}

/** Whether two IPv4 addresses are in the same network of `prefixLength` bits. */
export function sameNetwork(a: string, b: string, prefixLength: number): boolean {
  const [left, right] = [ipv4(a), ipv4(b)];
  if (left === null || right === null || prefixLength < 1 || prefixLength > 32) return false;
  const size = 2 ** (32 - prefixLength);
  return Math.floor(left / size) === Math.floor(right / size);
}

function httpBase(host: string, port: number): string {
  return `http://${host.includes(":") ? `[${host}]` : host}:${port}`;
}

/**
 * Validates an address typed by the viewer, with the engine's own rules for `base_url`. Returns
 * it without trailing slashes, or null.
 */
export function parseCustomAddress(raw: string): string | null {
  const value = raw.trim();
  if (value.length > 512 || !/^https?:\/\/[^/?#@\\]/i.test(value) || /[\s?#@"<>\\]/.test(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    if (!url.hostname || url.port === "0") return null;
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

type PageLocation = Pick<Location, "origin" | "hostname">;

export interface AddressList {
  options: Address[];
  /** The one used until the viewer picks another. */
  automatic: Address;
}

/**
 * Every address worth offering, most specific first, without repeats. Automatic is the engine's
 * adapter on the network the dashboard is open at (this browser already reaches that network),
 * then `public_url`, then the dashboard itself, which this browser reaches by definition.
 */
export function listAddresses(
  engine: Pick<Engine, "id" | "publicUrl" | "addresses">,
  network: EngineNetwork | null,
  custom: string[],
  page: PageLocation,
): AddressList {
  const options: Address[] = [];
  const add = (address: Address) => {
    const known = options.find((item) => item.base === address.base);
    if (known) return known;
    options.push(address);
    return address;
  };
  const dashboard: Address = {
    base: page.origin + proxyUrl(engine.id, "").slice(0, -1),
    kind: "dashboard",
    label: "Through this dashboard",
    note: "Video passes through the dashboard's machine.",
  };
  const configured = engine.publicUrl
    ? add({
        base: engine.publicUrl.replace(/\/+$/, ""),
        kind: "configured",
        label: "Configured address",
      })
    : null;
  for (const { name, url } of engine.addresses) {
    add({ base: url.replace(/\/+$/, ""), kind: "configured", label: name });
  }
  for (const base of custom) add({ base, kind: "custom", label: "Custom address" });
  let nearby: Address | null = null;
  for (const adapter of network?.adapters ?? []) {
    const address = add({
      base: httpBase(adapter.address, adapter.port),
      kind: "adapter",
      label: `Engine network (${adapter.name})`,
    });
    if (sameNetwork(page.hostname, adapter.address, adapter.prefixLength)) nearby ??= address;
  }
  add(dashboard);
  if (network?.port && network.loopback) {
    add({
      base: httpBase("127.0.0.1", network.port),
      kind: "localhost",
      label: "Localhost",
      note: "Only works on the engine's own machine.",
    });
  }
  if (network?.port && network.publicIp && !network.loopbackOnly) {
    add({
      base: httpBase(network.publicIp, network.port),
      kind: "internet",
      label: "Public IP",
      note: "Needs port forwarding, which exposes the engine's API without a login.",
    });
  }
  return { options, automatic: nearby ?? configured ?? dashboard };
}

// ---------------------------------------------------------------------------------------------
// Saved choices

const MAX_CUSTOM = 8;
const listeners = new Set<() => void>();
/** Kept in memory too, so a choice applies when storage is blocked. */
const memory = new Map<string, string | null>();

function read(key: string): string | null {
  return memory.has(key) ? (memory.get(key) ?? null) : readPreference(key);
}

function write(key: string, value: string | null) {
  memory.set(key, value);
  writePreference(key, value);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  // Another tab changed a preference: what storage says now wins over this tab's copy.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null) memory.clear();
    else memory.delete(event.key);
    listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Forgets this tab's copies; tests clear storage between cases. */
export function resetAddressMemory() {
  memory.clear();
}

function usePreference(key: string): string | null {
  return useSyncExternalStore(subscribe, () => read(key));
}

function parseCustom(raw: string | null): string[] {
  try {
    const value = JSON.parse(raw ?? "[]") as unknown;
    if (!Array.isArray(value)) return [];
    return value
      .flatMap((item) => (typeof item === "string" ? (parseCustomAddress(item) ?? []) : []))
      .slice(0, MAX_CUSTOM);
  } catch {
    return [];
  }
}

export interface Addresses extends AddressList {
  selected: Address;
  /** Whether the viewer has not picked one. */
  isAutomatic: boolean;
  /** Null returns to automatic. */
  choose: (base: string | null) => void;
  custom: string[];
  /** Saves and selects an address; false when it is invalid or the list is full. */
  addCustom: (raw: string) => boolean;
  removeCustom: (base: string) => void;
  /** The engine accepts `base_url` (M3U links, casting). */
  baseUrl: boolean;
}

/** The addresses of one engine and the viewer's choice, shared by every button that uses them. */
export function useAddresses(engine: Engine | null): Addresses | null {
  const id = engine?.id ?? "";
  const network = useQuery({
    queryKey: ["engine-network", id],
    queryFn: async ({ signal }) => {
      const response = await fetch(proxyUrl(id, "engine"), {
        signal,
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`engine summary unavailable (HTTP ${response.status})`);
      return parseEngineNetwork(await response.json());
    },
    enabled: engine !== null,
    staleTime: 60_000,
    retry: false,
  });
  const choiceKey = `outpace-dash:address:${id}:${window.location.host}`;
  const customKey = `outpace-dash:addresses:${id}`;
  const choice = usePreference(choiceKey);
  const savedCustom = usePreference(customKey);
  const custom = useMemo(() => parseCustom(savedCustom), [savedCustom]);
  const choose = useCallback((base: string | null) => write(choiceKey, base), [choiceKey]);

  return useMemo(() => {
    if (!engine) return null;
    const list = listAddresses(engine, network.data ?? null, custom, window.location);
    // A saved choice the engine no longer offers falls back to automatic, but not while the
    // engine has not answered: the link must not change under the viewer.
    const picked =
      choice === null
        ? undefined
        : (list.options.find((item) => item.base === choice) ??
          (network.data ? undefined : { base: choice, kind: "adapter" as const, label: choice }));
    return {
      ...list,
      selected: picked ?? list.automatic,
      isAutomatic: picked === undefined,
      choose,
      custom,
      addCustom: (raw: string) => {
        const base = parseCustomAddress(raw);
        if (!base) return false;
        if (!list.options.some((item) => item.base === base)) {
          if (custom.length >= MAX_CUSTOM) return false;
          write(customKey, JSON.stringify([...custom, base]));
        }
        choose(base);
        return true;
      },
      removeCustom: (base: string) => {
        const left = custom.filter((item) => item !== base);
        write(customKey, left.length ? JSON.stringify(left) : null);
        if (choice === base) choose(null);
      },
      baseUrl: network.data?.baseUrl === true,
    };
  }, [engine, network.data, custom, choice, choose, customKey]);
}

/**
 * The addresses to offer a renderer. Localhost and the public IP never help a TV on the engine's
 * network, and neither does a dashboard opened on loopback.
 */
export function rendererAddresses(
  options: Address[],
  hostname = window.location.hostname,
): Address[] {
  const local = /^(localhost|127\.|\[::1\])/.test(hostname);
  return options.filter(
    ({ kind }) => kind !== "localhost" && kind !== "internet" && !(local && kind === "dashboard"),
  );
}
