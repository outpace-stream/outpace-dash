import { EngineBroadcasts, Notice } from "@/components/broadcasts/EngineBroadcasts";
import { useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

/** Broadcasts of the selected engine. */
export function BroadcastsPage() {
  const engines = useEngines();
  const { engineId, engine } = useEngineScope();

  let body: React.ReactNode;
  if (engine) {
    body = <EngineBroadcasts key={engine.id} engine={engine} />;
  } else if (engines.isPending) {
    body = <p className="text-sm text-muted-foreground">Loading engines…</p>;
  } else if (engines.error) {
    body = <Notice title="The engine list is unavailable">{engines.error.message}</Notice>;
  } else if (engineId === null) {
    body = (
      <Notice title="No engines configured">Add engines to the dashboard's config file.</Notice>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader section={sectionFor("/broadcasts")} />
      <div className="flex min-w-0 flex-col gap-6">{body}</div>
    </div>
  );
}
