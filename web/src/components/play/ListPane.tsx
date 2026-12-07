import type { ReactNode, Ref } from "react";

import { cn } from "@/lib/utils";

/**
 * The list under the Play and Search forms (history, search results). Both tabs use it, so the
 * two lists have the same size: on a tablet or desktop a fixed-height pane that scrolls its rows
 * under its header; on a phone the rows flow with the page.
 */
export function ListPane({
  title,
  description,
  label,
  children,
  testId,
  actions,
  headingRef,
}: {
  title: string;
  description?: ReactNode;
  /** Controls beside the title, such as a Clear button. */
  actions?: ReactNode;
  /** Makes the heading focusable (`tabIndex={-1}`), for moving focus there after a change. */
  headingRef?: Ref<HTMLHeadingElement>;
  /** Accessible name of the region. */
  label: string;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <section
      aria-label={label}
      data-testid={testId}
      className="flex min-w-0 flex-col rounded-xl border bg-card sm:h-[min(32rem,calc(100dvh-20rem))] sm:min-h-64"
    >
      <div className="flex min-w-0 shrink-0 flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1 basis-48">
          <h2
            ref={headingRef}
            tabIndex={headingRef ? -1 : undefined}
            className={cn("text-base font-semibold", headingRef && "focus:outline-none")}
          >
            {title}
          </h2>
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-2">
        {children}
      </div>
    </section>
  );
}

/** A row of a list pane: stacked on a phone, one line from `sm`. */
export function ListRow({
  children,
  className,
  testId,
}: {
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  return (
    <li
      data-testid={testId}
      className={cn(
        "flex min-w-0 flex-col gap-2 rounded-lg px-2 py-2 hover:bg-muted/40 sm:flex-row sm:items-center sm:gap-3",
        className,
      )}
    >
      {children}
    </li>
  );
}
