import { type ScopeSearch, validateScopeSearch } from "@/lib/scope";

/** Search params of `/settings`: the group shown (`all` when absent, a scope, or `dashboard`). */
export interface SettingsSearch extends ScopeSearch {
  group?: string;
}

const GROUP_PATTERN = /^[a-z0-9_-]{1,32}$/;

export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const result: SettingsSearch = validateScopeSearch(search);
  if (typeof search.group === "string" && GROUP_PATTERN.test(search.group)) {
    result.group = search.group;
  }
  return result;
}
