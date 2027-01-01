import type { ReactNode, Ref } from "react";

import { cn } from "@/lib/utils";

export interface SideListItem {
  id: string;
  label: string;
  count?: ReactNode;
}

/**
 * Picks one of many groups, beside the content it filters. Shown from `lg`; a page pairs it with
 * a native select below that.
 */
export function SideList({
  label,
  items,
  current,
  onSelect,
  disabled,
  currentRef,
}: {
  label: string;
  items: SideListItem[];
  current: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
  currentRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <nav aria-label={label} className="hidden w-52 shrink-0 lg:block">
      <ul className="flex flex-col">
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              ref={item.id === current ? currentRef : undefined}
              aria-current={item.id === current ? "true" : undefined}
              disabled={disabled}
              title={item.label}
              onClick={() => onSelect(item.id)}
              className={cn(
                "flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring disabled:pointer-events-none",
                item.id === current
                  ? "bg-accent font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="min-w-0 truncate">{item.label}</span>
              {item.count !== undefined ? (
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {item.count}
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
