import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback } from "react";

import { type Engine, isEngineId, useEngines } from "@/lib/engines";
import { readPreference, writePreference } from "@/lib/storage";

/** The viewer's last selected engine id. */
export const SCOPE_KEY = "outpace-dash:engine";

/** Search params shared by every route. */
export interface ScopeSearch {
  engine?: string;
}

export function validateScopeSearch(search: Record<string, unknown>): ScopeSearch {
  return isEngineId(search.engine) ? { engine: search.engine } : {};
}

export function savedScope(): string | null {
  const saved = readPreference(SCOPE_KEY);
  return isEngineId(saved) ? saved : null;
}

export function saveScope(engineId: string) {
  writePreference(SCOPE_KEY, engineId);
}

/**
 * The URL decides the engine; with no valid `engine` param, the viewer's saved choice is restored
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

/**
 * The engine the dashboard shows: the requested one when it is configured, else the viewer's
 * saved one, else the first reachable engine, else the first configured one.
 */
export function resolveEngine(
  engines: readonly Engine[],
  requested: string | null,
  saved: string | null,
): Engine | null {
  return (
    engines.find((item) => item.id === requested) ??
    engines.find((item) => item.id === saved) ??
    engines.find((item) => item.reachable) ??
    engines[0] ??
    null
  );
}

export interface EngineScope {
  /**
   * The selected engine's id: the URL's `engine` before the engine list loads, then the resolved
   * engine (null only when no engine is configured, or the list has not loaded and the URL names
   * none).
   */
  engineId: string | null;
  /** The selected engine's record, once the engine list has loaded. */
  engine: Engine | null;
  label: string;
  /**
   * Selects an engine. `persist: false` leaves the viewer's saved choice alone, for fallbacks the
   * viewer did not pick.
   */
  setScope: (engineId: string, options?: { replace?: boolean; persist?: boolean }) => void;
}

export function useEngineScope(): EngineScope {
  const search = useSearch({ strict: false }) as ScopeSearch;
  const navigate = useNavigate();
  const engines = useEngines();
  const requested = search.engine ?? null;
  const list = engines.data?.engines;
  const engine = list ? resolveEngine(list, requested, savedScope()) : null;
  const engineId = list ? (engine?.id ?? null) : requested;

  const setScope = useCallback(
    (next: string, options?: { replace?: boolean; persist?: boolean }) => {
      if (options?.persist !== false) saveScope(next);
      void navigate({
        to: ".",
        search: (prev: ScopeSearch) => ({ ...prev, engine: next }),
        replace: options?.replace,
      });
    },
    [navigate],
  );

  const label = engine?.name ?? engineId ?? (list ? "No engines" : "Loading engines");
  return { engineId, engine, label, setScope };
}
