import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";

import { type Engine, isEngineId, useEngines } from "@/lib/engines";
import { readPreference, writePreference } from "@/lib/storage";

/** Saved scope: an engine id, or `ALL` for the merged view. */
export const SCOPE_KEY = "outpace-dash:engine";
const ALL = "all";

/** Search params shared by every route. No `engine` means "All engines". */
export interface ScopeSearch {
  engine?: string;
}

export function validateScopeSearch(search: Record<string, unknown>): ScopeSearch {
  return isEngineId(search.engine) ? { engine: search.engine } : {};
}

export function savedScope(): string | null {
  const saved = readPreference(SCOPE_KEY);
  return saved !== ALL && isEngineId(saved) ? saved : null;
}

export function saveScope(engineId: string | null) {
  writePreference(SCOPE_KEY, engineId ?? ALL);
}

/**
 * The URL decides the scope; with no valid `engine` param, the viewer's saved choice is restored
 * once at startup. Returns the URL to load (unchanged when nothing needs restoring).
 */
export function withSavedScope(href: string): string {
  const url = new URL(href, "http://dash.invalid");
  if (isEngineId(url.searchParams.get("engine"))) return href;
  const saved = savedScope();
  if (!saved) return href;
  url.searchParams.set("engine", saved);
  return `${url.pathname}${url.search}${url.hash}`;
}

export interface EngineScope {
  /** Selected engine id, or null for All engines. */
  engineId: string | null;
  /** The selected engine's record, once the engine list has loaded. */
  engine: Engine | null;
  label: string;
  /**
   * Changes the scope. `persist: false` leaves the viewer's saved choice alone, for fallbacks the
   * viewer did not pick.
   */
  setScope: (engineId: string | null, options?: { replace?: boolean; persist?: boolean }) => void;
}

export function useEngineScope(): EngineScope {
  const search = useSearch({ strict: false }) as ScopeSearch;
  const navigate = useNavigate();
  const engines = useEngines();
  const engineId = search.engine ?? null;
  const engine = engines.data?.engines.find((item) => item.id === engineId) ?? null;

  const setScope = useCallback(
    (next: string | null, options?: { replace?: boolean; persist?: boolean }) => {
      if (options?.persist !== false) saveScope(next);
      void navigate({
        to: ".",
        search: (prev: ScopeSearch) => ({ ...prev, engine: next ?? undefined }),
        replace: options?.replace,
      });
    },
    [navigate],
  );

  const label = engineId === null ? "All engines" : (engine?.name ?? engineId);
  return { engineId, engine, label, setScope };
}
