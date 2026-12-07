import type { CurrentStream } from "@/lib/player-controller";

/** A short label for a stream without a known name: its id, shortened in the middle. */
export function shortSelector(selector: string): string {
  return selector.length > 20 ? `${selector.slice(0, 12)}…${selector.slice(-6)}` : selector;
}

/**
 * The open stream's name for navigation: the title it was started with, else the player's
 * heading (its status title once known), else its id shortened.
 */
export function streamLabel(current: CurrentStream, heading: string | null): string {
  if (current.title) return current.title;
  if (heading && heading !== current.selector) return heading;
  return shortSelector(current.selector);
}

/** The open stream's full name with its id, for a tooltip. */
export function streamFullName(current: CurrentStream, heading: string | null): string {
  const name = current.title ?? (heading && heading !== current.selector ? heading : null);
  return name ? `${name} (${current.selector})` : current.selector;
}
