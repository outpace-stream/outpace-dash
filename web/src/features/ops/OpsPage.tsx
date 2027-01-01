import type { ReactNode } from "react";
import { PageHeader } from "@/components/layout/Page";
import type { SectionPath } from "@/lib/sections";

/** Page frame for the operations sections: the shared header, then the section's content. */
export function OpsPage({ path, children }: { path: SectionPath; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader path={path} />
      {children}
    </div>
  );
}
