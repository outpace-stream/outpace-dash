import { useId } from "react";

import { cn } from "@/lib/utils";

export interface SortPickerOption<K extends string> {
  key: K;
  label: string;
  /** Text reads "A to Z"; numbers read "high to low". */
  kind: "text" | "number";
}

const DIRECTIONS = {
  text: { asc: "A to Z", desc: "Z to A" },
  number: { desc: "high to low", asc: "low to high" },
} as const;

/**
 * A sort control for lists without headers (phone cards): one option per column and direction,
 * the natural direction first.
 */
export function SortPicker<K extends string>({
  options,
  sort,
  onChange,
  className,
}: {
  options: SortPickerOption<K>[];
  sort: { key: K; direction: "asc" | "desc" };
  onChange: (sort: { key: K; direction: "asc" | "desc" }) => void;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("flex items-center gap-2 text-xs", className)}>
      <label htmlFor={id} className="shrink-0 text-muted-foreground">
        Sort by
      </label>
      <select
        id={id}
        value={`${sort.key}:${sort.direction}`}
        onChange={(event) => {
          const value = event.target.value;
          const at = value.lastIndexOf(":");
          const option = options.find((item) => item.key === value.slice(0, at));
          if (!option) return;
          onChange({ key: option.key, direction: value.slice(at + 1) === "asc" ? "asc" : "desc" });
        }}
        className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs"
      >
        {options.flatMap((option) =>
          Object.entries(DIRECTIONS[option.kind]).map(([direction, words]) => (
            <option key={`${option.key}:${direction}`} value={`${option.key}:${direction}`}>
              {option.label}, {words}
            </option>
          )),
        )}
      </select>
    </div>
  );
}
