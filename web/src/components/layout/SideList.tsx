import { TriangleAlert } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { cn } from "@/lib/utils";

export interface SideListItem {
  id: string;
  label: string;
  count?: ReactNode;
  /** Something is wrong with this one, in a few words. */
  warning?: string;
}

/** Classes of one entry, for lists built from links instead of `SideList`'s buttons. */
export function sideItemClass(current: boolean) {
  return cn(
    "flex min-h-9 w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring disabled:pointer-events-none",
    current
      ? "bg-accent font-medium text-foreground"
      : "text-muted-foreground hover:text-foreground",
  );
}

/** An entry's name, warning and count. */
export function SideItemContent({ item }: { item: SideListItem }) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.warning ? (
        <>
          <TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warning" />
          <span className="sr-only">{item.warning}</span>
        </>
      ) : null}
      {item.count !== undefined ? (
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{item.count}</span>
      ) : null}
    </>
  );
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
              title={item.warning ? `${item.label}: ${item.warning}` : item.label}
              onClick={() => onSelect(item.id)}
              className={sideItemClass(item.id === current)}
            >
              <SideItemContent item={item} />
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
