import type { ReactNode, Ref } from "react";

import { type SectionPath, sectionFor } from "@/lib/sections";
import { cn } from "@/lib/utils";

/**
 * The page's title and, on the right, the actions that concern the whole page: at most one of
 * them primary.
 */
export function PageHeader({ path, children }: { path: SectionPath; children?: ReactNode }) {
  return (
    <div className="flex min-h-9 min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h1 className="text-xl font-semibold tracking-tight">{sectionFor(path).label}</h1>
      {children ? <div className="flex min-w-0 flex-wrap gap-2">{children}</div> : null}
    </div>
  );
}

/**
 * A section page. Headed sections are panels; the title, filters, forms and side lists sit
 * directly on the page (see "UI Rules" in AGENTS.md).
 */
export function Page({
  path,
  actions,
  children,
}: {
  path: SectionPath;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <PageHeader path={path}>{actions}</PageHeader>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </div>
  );
}

/** The one box of the layout. Mark it with `data-panel`, and never put a panel in a panel. */
export const panelClass = "min-w-0 rounded-xl border bg-card px-4 sm:px-5";

/** A headed panel: title, count, actions and a hairline, then the content, split by hairlines. */
export function Section({
  title,
  count,
  description,
  actions,
  label,
  headingRef,
  testId,
  className,
  children,
}: {
  title: string;
  count?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Accessible name of the region, when the title alone is not enough. */
  label?: string;
  /** Makes the heading focusable (`tabIndex={-1}`), for moving focus there after a change. */
  headingRef?: Ref<HTMLHeadingElement>;
  testId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      data-panel
      aria-label={label ?? title}
      data-testid={testId}
      className={cn(panelClass, "pt-2 pb-3", className)}
    >
      <div className="flex min-h-10 min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b pb-2">
        <div className="min-w-0 flex-1 basis-24">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2
              ref={headingRef}
              tabIndex={headingRef ? -1 : undefined}
              className="min-w-0 truncate text-[15px] font-semibold focus:outline-none"
            >
              {title}
            </h2>
            {count !== undefined && count !== null ? (
              <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{count}</span>
            ) : null}
          </div>
          {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? (
          <div className="flex min-w-0 flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** What a section shows instead of rows: loading, nothing yet, no matches. */
export function SectionText({ children }: { children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-center gap-2 py-4 text-sm text-muted-foreground">{children}</p>
  );
}

/** A panel that only says something: nothing here yet, a feature off, no answer. */
export function MessageSection({
  title,
  testId,
  children,
}: {
  title: string;
  testId?: string;
  children: ReactNode;
}) {
  return (
    <Section title={title} testId={testId}>
      <SectionText>{children}</SectionText>
    </Section>
  );
}

/** Classes for a row in a `divide-y` list: stacked on a phone, one line from `sm`. */
export const rowClass =
  "relative isolate flex min-w-0 flex-col gap-2 py-3 before:absolute before:-inset-x-2 before:inset-y-0 before:-z-10 before:rounded-sm hover:before:bg-muted/50 sm:flex-row sm:items-center sm:gap-4";
