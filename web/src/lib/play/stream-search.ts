/**
 * Stream-name search on one engine, over one or more search sources. A source is where a stream
 * was found; `network` and `selector` are how it plays.
 *
 * Engines before v1.9.0 only have `GET /search`, which is AceStream alone and has its own format.
 * It is read here as a single `acestream` source, so the page knows one model.
 */
import { fetchEngineFeatures, parseErrorBody, proxyUrl } from "@/lib/play/api";
import { isNetworkName } from "@/lib/play/search";
import { DEFAULT_NETWORK } from "@/lib/play/selector";
import { readPreference, writePreference } from "@/lib/storage";

export interface SearchSource {
  id: string;
  name: string;
  /** Turned on in the engine's configuration. */
  enabled: boolean;
  /** The environment variable that turns it on, when the engine names one. */
  env: string | null;
}

export interface SearchSources {
  sources: SearchSource[];
  /** The engine has only the older `GET /search`. */
  legacy: boolean;
}

export interface SearchResult {
  source: string;
  network: string;
  selector: string;
  name: string;
  categories: string[];
  bitrate: number | null;
  disabled: boolean;
}

/** How one source answered. */
export interface SourceStatus {
  id: string;
  name: string;
  /** Why it returned nothing, or null when it answered. */
  error: string | null;
  /** When it can be asked again (epoch ms), if the engine said. */
  retryAt: number | null;
  more: boolean;
}

export interface SearchPage {
  results: SearchResult[];
  sources: SourceStatus[];
  /** Cursor of the next page, or null at the end. */
  next: string | null;
}

/** A whole search that failed, as opposed to one of its sources. */
export class SearchError extends Error {
  readonly code: string | null;

  constructor(message: string, code: string | null) {
    super(message);
    this.name = "SearchError";
    this.code = code;
  }
}

/** Results asked of each source per page. */
export const SEARCH_PAGE_SIZE = 20;

const LEGACY_SOURCE = {
  id: "acestream",
  name: "AceStream",
  env: "OUTPACE_COMPAT_ACESTREAM_SERVICES",
};

const SEARCH_MESSAGES: Record<string, string> = {
  search_disabled: "Search is not enabled on this engine.",
  search_invalid_query: "The search text is not valid.",
  search_rate_limited: "Cooling down after a burst or a failure.",
  search_busy: "Two searches are already running on this engine.",
  search_unavailable: "The search service is unavailable.",
  search_timeout: "The search service did not answer in time.",
  search_upstream_unavailable: "The search service could not be reached.",
  search_invalid_upstream_response: "The search service sent an invalid answer.",
  search_response_too_large: "The search answer was too large; try a narrower query.",
  search_source_disabled: "Turned off on this engine.",
  search_unknown_source: "This engine no longer has one of the chosen sources. Reload the page.",
  search_invalid_cursor: "These results are out of date. Search again.",
};

export function searchErrorMessage(code: string | null): string {
  return (code && SEARCH_MESSAGES[code]) || "Search failed.";
}

type Json = Record<string, unknown>;

const HEX40 = /^[0-9a-fA-F]{40}$/;
/** A selector as the engine prints it: visible ASCII only. */
const SELECTOR = /^[\x21-\x7e]{1,512}$/;

function objects(value: unknown): Json[] {
  return Array.isArray(value)
    ? value.filter((item): item is Json => typeof item === "object" && item !== null)
    : [];
}

function object(value: unknown): Json {
  return objects([value])[0] ?? {};
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function retryAt(seconds: number | null, now: number): number | null {
  return seconds !== null && seconds > 0 ? now + seconds * 1000 : null;
}

/** The fields both formats share. */
function commonFields(item: Json, group: string | null) {
  return {
    name: text(item.name) ?? group ?? "",
    categories: Array.isArray(item.categories)
      ? item.categories.filter((c): c is string => typeof c === "string")
      : [],
    bitrate: num(item.bitrate),
    disabled: item.disabled === true,
  };
}

export function parseSearchSources(body: unknown): SearchSource[] {
  return objects(object(body).sources).flatMap((item) => {
    const id = text(item.id);
    if (!id) return [];
    return [
      { id, name: text(item.name) ?? id, enabled: item.enabled === true, env: text(item.env) },
    ];
  });
}

/** `GET /search/streams`. */
export function parseSearchPage(body: unknown, now = Date.now()): SearchPage {
  const raw = object(body);
  return {
    results: objects(raw.results).flatMap((item) => {
      const source = text(item.source);
      const network = text(item.network);
      const selector = text(item.id);
      if (!source || !network || !isNetworkName(network)) return [];
      if (!selector || !SELECTOR.test(selector)) return [];
      return [{ source, network, selector, ...commonFields(item, text(item.group)) }];
    }),
    sources: objects(raw.sources).flatMap((item) => {
      const id = text(item.id);
      if (!id) return [];
      const code = text(item.error);
      return [
        {
          id,
          name: text(item.name) ?? id,
          error: code ? searchErrorMessage(code) : null,
          retryAt: retryAt(num(item.retry_after), now),
          more: item.more === true,
        },
      ];
    }),
    next: text(raw.next),
  };
}

/** The older `GET /search`, page `page` (zero-based). */
export function parseLegacyPage(body: unknown, page: number): SearchPage {
  const result = object(object(body).result);
  const groups = objects(result.results);
  const more =
    groups.length >= SEARCH_PAGE_SIZE && (page + 1) * SEARCH_PAGE_SIZE < (num(result.total) ?? 0);
  return {
    results: groups.flatMap((group) =>
      objects(group.items).flatMap((item) => {
        if (typeof item.infohash !== "string" || !HEX40.test(item.infohash)) return [];
        return [
          {
            source: LEGACY_SOURCE.id,
            network: DEFAULT_NETWORK,
            selector: `ih:${item.infohash.toLowerCase()}`,
            ...commonFields(item, text(group.name)),
          },
        ];
      }),
    ),
    sources: [{ id: LEGACY_SOURCE.id, name: LEGACY_SOURCE.name, error: null, retryAt: null, more }],
    next: more ? String(page + 1) : null,
  };
}

async function get(engineId: string, path: string, signal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(proxyUrl(engineId, path), {
      signal,
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new SearchError("The engine could not be reached.", null);
  }
}

/** What `engineId` can search. Throws when the engine does not say. */
export async function fetchSearchSources(
  engineId: string,
  signal?: AbortSignal,
): Promise<SearchSources> {
  const response = await get(engineId, "search/sources", signal);
  if (response.ok) return { sources: parseSearchSources(await response.json()), legacy: false };
  if (response.status !== 404) {
    throw new SearchError(`The engine answered HTTP ${response.status}.`, null);
  }
  const { search } = await fetchEngineFeatures(engineId, signal);
  if (search === null) throw new SearchError("The engine does not report search.", null);
  return { sources: [{ ...LEGACY_SOURCE, enabled: search }], legacy: true };
}

export interface SearchRequest {
  query: string;
  /** Source ids to ask. */
  sources: string[];
  cursor: string | null;
  legacy: boolean;
}

/** One page of results. A source that fails is part of the page; only a whole failure throws. */
export async function searchStreams(
  engineId: string,
  { query, sources, cursor, legacy }: SearchRequest,
  signal?: AbortSignal,
): Promise<SearchPage> {
  const params = new URLSearchParams({ query });
  const page = Number(cursor ?? 0);
  if (legacy) {
    params.set("page", String(page));
    params.set("page_size", String(SEARCH_PAGE_SIZE));
  } else {
    params.set("limit", String(SEARCH_PAGE_SIZE));
    params.set("sources", sources.join(","));
    if (cursor) params.set("cursor", cursor);
  }
  const path = legacy ? "search" : "search/streams";
  const response = await get(engineId, `${path}?${params}`, signal);
  const body = await response.text();
  if (response.ok) {
    return legacy ? parseLegacyPage(JSON.parse(body), page) : parseSearchPage(JSON.parse(body));
  }
  const { code, message } = parseErrorBody(response.status, body);
  const known = code?.startsWith("search_") ? searchErrorMessage(code) : null;
  if (legacy && known) {
    // The old route reports its one source's failure as the status of the whole request.
    const wait = num(Number(response.headers.get("retry-after") ?? Number.NaN));
    return {
      results: [],
      sources: [
        {
          id: LEGACY_SOURCE.id,
          name: LEGACY_SOURCE.name,
          error: known,
          retryAt: retryAt(wait, Date.now()),
          more: false,
        },
      ],
      next: String(page),
    };
  }
  if (response.status === 404) {
    throw new SearchError(searchErrorMessage("search_disabled"), "search_disabled");
  }
  throw new SearchError(known ?? message, code);
}

const skippedKey = (engineId: string) => `outpace-dash:search-skipped:${engineId}`;

/**
 * The source ids the viewer turned off for an engine. Saving these rather than the chosen ones
 * means a source the operator adds later is searched until the viewer says otherwise.
 */
export function savedSkippedSources(engineId: string): string[] {
  try {
    const saved: unknown = JSON.parse(readPreference(skippedKey(engineId)) ?? "[]");
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function saveSkippedSources(engineId: string, ids: string[]): void {
  writePreference(skippedKey(engineId), ids.length ? JSON.stringify(ids) : null);
}

/** The sources to search: the enabled ones not skipped, or every enabled one if that leaves none. */
export function selectedSources(sources: SearchSource[], skipped: string[]): string[] {
  const enabled = sources.filter((source) => source.enabled).map((source) => source.id);
  const kept = enabled.filter((id) => !skipped.includes(id));
  return kept.length ? kept : enabled;
}

/**
 * The ids to save as skipped once `chosen` is picked. Sources that are off or gone keep their saved
 * choice, so they come back the way the viewer left them.
 */
export function skippedAfter(
  sources: SearchSource[],
  skipped: string[],
  chosen: string[],
): string[] {
  const enabled = sources.filter((source) => source.enabled).map((source) => source.id);
  return [
    ...skipped.filter((id) => !enabled.includes(id)),
    ...enabled.filter((id) => !chosen.includes(id)),
  ];
}
