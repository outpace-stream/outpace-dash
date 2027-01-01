import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** A column header that sorts the table: the whole cell is the button, with the order's arrow. */
export function SortHeader<Column extends string>({
  column,
  sort,
  onSort,
  align = "left",
  className,
  buttonClassName,
  title,
  children,
}: {
  column: Column;
  sort: { column: Column; direction: "asc" | "desc" } | null;
  onSort: (column: Column) => void;
  align?: "left" | "right";
  className?: string;
  buttonClassName?: string;
  title?: string;
  children: ReactNode;
}) {
  const active = sort?.column === column;
  const Icon = !active ? ChevronsUpDown : sort.direction === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
      className={cn("p-0 text-left font-medium text-muted-foreground", className)}
      title={title}
    >
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          "group flex w-full min-w-0 items-center gap-1 px-2 py-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          align === "right" && "flex-row-reverse text-right",
          active && "text-foreground",
          buttonClassName,
        )}
      >
        <span className="min-w-0 leading-tight">{children}</span>
        <Icon
          aria-hidden
          className={cn(
            "size-3 shrink-0",
            !active && "opacity-0 group-hover:opacity-60 group-focus-visible:opacity-60",
          )}
        />
      </button>
    </th>
  );
}
