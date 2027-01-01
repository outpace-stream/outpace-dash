import type { SearchSource } from "@/lib/play/stream-search";

/**
 * Which search sources to ask. Shown with a single source too, so it is always clear where the
 * results come from. The last selected source cannot be cleared.
 */
export function SourcePicker({
  sources,
  selected,
  onChange,
}: {
  sources: SearchSource[];
  selected: string[];
  onChange: (selected: string[]) => void;
}) {
  return (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <legend className="float-left mr-4 text-xs text-muted-foreground">Sources</legend>
      {sources.map((source) => {
        const checked = source.enabled && selected.includes(source.id);
        const only = checked && selected.length === 1;
        const hint = !source.enabled
          ? `Off on this engine${source.env ? `: set ${source.env}=1` : ""}`
          : only
            ? "At least one source stays selected"
            : undefined;
        return (
          <label key={source.id} title={hint} className="flex min-w-0 items-center gap-2">
            <input
              type="checkbox"
              checked={checked}
              disabled={!source.enabled || only}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...selected, source.id]
                    : selected.filter((id) => id !== source.id),
                )
              }
            />
            <span className={source.enabled ? "truncate" : "truncate text-muted-foreground"}>
              {source.name}
              {source.enabled ? null : " (off)"}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
