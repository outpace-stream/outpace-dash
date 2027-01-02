import type { PlayRequest } from "@/lib/player-controller";

/** A stream with a name: an open player, or a request that has no heading yet. */
type Named = PlayRequest & { heading?: string | null };

/** A short label for a stream without a known name: its id, shortened in the middle. */
export function shortSelector(selector: string): string {
  return selector.length > 20 ? `${selector.slice(0, 12)}…${selector.slice(-6)}` : selector;
}

/** The title it was started with, else the player's heading unless that is only the id. */
function knownName({ title, heading, selector }: Named): string | null {
  return title ?? (heading && heading !== selector ? heading : null);
}

/** A stream's name for navigation and choices: its known name, else its id shortened. */
export function streamLabel(stream: Named): string {
  return knownName(stream) || shortSelector(stream.selector);
}

/** A stream's full name with its id, for a tooltip. */
export function streamFullName(stream: Named): string {
  const name = knownName(stream);
  return name ? `${name} (${stream.selector})` : stream.selector;
}
