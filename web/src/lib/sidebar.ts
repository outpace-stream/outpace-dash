import { useCallback, useState } from "react";

import { readPreference, writePreference } from "@/lib/storage";

export const SIDEBAR_KEY = "outpace-dash:sidebar";

/** The saved sidebar state: collapsed to an icon rail only when the viewer chose it. */
export function readSidebarCollapsed(): boolean {
  return readPreference(SIDEBAR_KEY) === "collapsed";
}

/**
 * Whether the tablet and desktop sidebar is collapsed to an icon rail, remembered per browser.
 * Storage may be unavailable; the choice then lasts for this page load.
 */
export function useSidebarCollapsed(): [boolean, (collapsed: boolean) => void] {
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const set = useCallback((next: boolean) => {
    setCollapsed(next);
    writePreference(SIDEBAR_KEY, next ? "collapsed" : null);
  }, []);
  return [collapsed, set];
}
