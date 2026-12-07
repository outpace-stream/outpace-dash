import { type ScopeSearch, validateScopeSearch } from "@/lib/scope";

/**
 * Search params of `/play`. `id` (with an optional `network`) opens the player for that stream
 * straight away, on the engine named by the shared `engine` scope param. The Streams monitor's
 * Play action links here: `/play?engine=home&network=ace&id=cid:...`.
 */
export interface PlaySearch extends ScopeSearch {
  id?: string;
  network?: string;
  /** The Play page's tab: Play (with history) or the stream open in the browser. */
  tab?: PlayTab;
}

export type PlayTab = "play" | "stream";

const TABS: readonly PlayTab[] = ["play", "stream"];

/**
 * The Play form's stream input. Fixed, so a stream started from another page (Search) can hand
 * focus back to it when its player closes.
 */
export const PLAY_INPUT_ID = "play-stream-input";

const NETWORK_PATTERN = /^[a-z0-9_-]{1,32}$/;

/** A provider network name the engine accepts in a stream route. */
export function isNetworkName(value: string): boolean {
  return NETWORK_PATTERN.test(value);
}

/** A stream selector as the engine prints it: no whitespace, no control characters. */
function isSelector(value: unknown): value is string {
  return typeof value === "string" && value.length <= 512 && /^[\x21-\x7e]+$/.test(value);
}

export function validatePlaySearch(search: Record<string, unknown>): PlaySearch {
  const result: PlaySearch = validateScopeSearch(search);
  if (TABS.includes(search.tab as PlayTab)) result.tab = search.tab as PlayTab;
  if (isSelector(search.id)) {
    result.id = search.id;
    // Kept even when malformed (but bounded), so the page can say why it did not open the link
    // instead of playing the id on another network. `isNetworkName` decides.
    if (isSelector(search.network)) result.network = search.network;
  }
  return result;
}
