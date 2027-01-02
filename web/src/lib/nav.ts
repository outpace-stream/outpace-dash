import { featureState, useNavEngineSummary } from "@/features/ops/api";
import { useEngineScope } from "@/lib/scope";
import type { Section } from "@/lib/sections";

export interface SectionAvailability {
  /** The selected engine reports this section's feature off. */
  disabled: boolean;
  /** Why it is disabled, for the entry's tooltip and accessible description. */
  reason: string | null;
}

const AVAILABLE: SectionAvailability = { disabled: false, reason: null };

/**
 * Which sections the selected engine supports, from its `GET /engine` feature flags. A flag the
 * engine does not report (older engine, unreachable, still loading) leaves the section enabled;
 * its page then explains what it finds.
 */
export function useSectionAvailability(): (section: Section) => SectionAvailability {
  const { engineId, engine } = useEngineScope();
  const summary = useNavEngineSummary(engineId);
  return (section) => {
    if (!section.feature) return AVAILABLE;
    const { key, listKey } = section.feature;
    const list = listKey ? summary.data?.features?.[listKey] : undefined;
    const on = Array.isArray(list) ? list.length > 0 : featureState(summary.data, key);
    if (on !== false) return AVAILABLE;
    const name = engine?.name ?? "this engine";
    return { disabled: true, reason: `Off on ${name}: ${section.feature.hint}` };
  };
}
