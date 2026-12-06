import { EngineBroadcasts, Notice } from "@/components/broadcasts/EngineBroadcasts";
import { StatusDot } from "@/components/shell/StatusDot";
import { useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

/** Broadcasts of the selected engine, or of every engine grouped by engine. */
export function BroadcastsPage() {
  const engines = useEngines();
  const { engineId, engine } = useEngineScope();
  const list = engines.data?.engines ?? [];

  let body: React.ReactNode;
  if (engines.isPending) {
    body = <p className="text-sm text-muted-foreground">Loading engines…</p>;
  } else if (engines.error) {
    body = <Notice title="The engine list is unavailable">{engines.error.message}</Notice>;
  } else if (engineId !== null) {
    body = engine ? (
      <EngineBroadcasts key={engine.id} engine={engine} />
    ) : (
      <Notice title="Unknown engine">No configured engine has the id {engineId}.</Notice>
    );
  } else if (list.length === 0) {
    body = (
      <Notice title="No engines configured">Add engines to the dashboard's config file.</Notice>
    );
  } else {
    body = list.map((item) => (
      <section key={item.id} aria-label={item.name} className="flex min-w-0 flex-col gap-3">
        <h2 className="flex min-w-0 items-center gap-2 font-semibold">
          <StatusDot
            state={item.reachable ? "ok" : "bad"}
            label={item.reachable ? "Reachable" : "Unreachable"}
          />
          <span className="truncate">{item.name}</span>
        </h2>
        <EngineBroadcasts engine={item} />
      </section>
    ));
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader section={sectionFor("/broadcasts")} />
      <div className="flex min-w-0 flex-col gap-6">{body}</div>
    </div>
  );
}
