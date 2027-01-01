import { EngineBroadcasts } from "@/components/broadcasts/EngineBroadcasts";
import { MessageSection, Page } from "@/components/layout/Page";
import { useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";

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
    body = (
      <MessageSection title="The engine list is unavailable">
        {engines.error.message}
      </MessageSection>
    );
  } else if (engineId === null) {
    body = (
      <MessageSection title="No engines configured">
        Add engines to the dashboard's config file.
      </MessageSection>
    );
  }

  return <Page path="/broadcasts">{body}</Page>;
}
