/**
 * Per-viewer preferences in localStorage. Storage can be missing or throw (private windows,
 * blocked site data), so every access is guarded and the app works without it.
 */
export function readPreference(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string | null): void {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Not persisted; the choice still applies for this page load.
  }
}
