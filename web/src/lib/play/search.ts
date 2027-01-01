import { type ScopeSearch, validateScopeSearch } from "@/lib/scope";

/**
 * Search params of `/watch`, the stream playing in the browser. `id` (with an optional
 * `network`) opens the player for that stream straight away, on the engine named by the shared
 * `engine` scope param. The Overview's Play action links here:
 * `/watch?engine=home&network=ace&id=cid:...`.
 */
export interface WatchSearch extends ScopeSearch {
  id?: string;
  network?: string;
}

/** A stream in the history entry of `/watch`, by its engine's id. */
export interface WatchedStream {
  engine: string;
  network: string;
  selector: string;
  title?: string;
}

/** The Play form's stream input. Fixed, so closing the player on `/watch` can focus it. */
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

export function validateWatchSearch(search: Record<string, unknown>): WatchSearch {
  const result: WatchSearch = validateScopeSearch(search);
  if (isSelector(search.id)) {
    result.id = search.id;
    // Kept even when malformed (but bounded), so the page can say why it did not open the link
    // instead of playing the id on another network. `isNetworkName` decides.
    if (isSelector(search.network)) result.network = search.network;
  }
  return result;
}

/** The Now playing page, where a player docks. */
export const WATCH_PATH = "/watch";
