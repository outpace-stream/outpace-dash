/**
 * Mixed content checks, kept apart from the play API so pages that only need this (the Engine
 * page) do not load it.
 */

/** Loopback hosts, which browsers treat as secure even over http. */
function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "localhost" || host === "[::1]" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * Whether loading `url` from a page served with `pageProtocol` is blocked as mixed content.
 * Browsers allow http to loopback (`localhost`, 127.0.0.0/8, `[::1]`) from an https page.
 */
export function isMixedContent(pageProtocol: string, url: string): boolean {
  if (pageProtocol !== "https:" || !/^http:\/\//i.test(url)) return false;
  try {
    return !isLoopbackHost(new URL(url).hostname);
  } catch {
    return true;
  }
}
