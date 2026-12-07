import type { ReactNode } from "react";

import { StatusDot } from "@/components/shell/StatusDot";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";
import { type Section, type SectionPath, sections } from "@/lib/sections";

export function sectionFor(path: SectionPath): Section {
  const section = sections.find((item) => item.path === path);
  if (!section) throw new Error(`unknown section ${path}`);
  return section;
}

function ScopeChip() {
  const engines = useEngines();
  const { engineId, engine, label } = useEngineScope();
  const count = engines.data?.engines.length;
  return (
    <span
      data-testid="scope-chip"
      className="inline-flex max-w-full items-center gap-2 self-start rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground"
    >
      {engineId !== null ? (
        <StatusDot
          state={engine ? (engine.reachable ? "ok" : "bad") : "unknown"}
          label={engine ? (engine.reachable ? "Reachable" : "Unreachable") : "Status unknown"}
        />
      ) : null}
      <span className="truncate">
        {label}
        {engineId === null && count !== undefined ? ` (${count})` : ""}
      </span>
    </span>
  );
}

export function PageHeader({ section }: { section: Section }) {
  return (
    <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{section.label}</h1>
        {/* On very short tablet and desktop windows the description gives its line to the content. */}
        <p className="text-sm text-muted-foreground [@media(min-width:48rem)_and_(max-height:35rem)]:sr-only">
          {section.description}
        </p>
      </div>
      <ScopeChip />
    </div>
  );
}

export function SectionPage({ path, children }: { path: SectionPath; children?: ReactNode }) {
  const section = sectionFor(path);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader section={section} />
      {children}
      <Card>
        <CardHeader>
          <CardTitle>Coming soon</CardTitle>
          <CardDescription>
            This section is a placeholder in the app shell. Its content arrives in a later release.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Page not found</CardTitle>
        <CardDescription>Pick a section from the navigation.</CardDescription>
      </CardHeader>
    </Card>
  );
}
