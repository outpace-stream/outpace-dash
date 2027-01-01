import { PlusIcon, RadioIcon } from "lucide-react";
import { useState } from "react";
import { AddressMenu } from "@/components/AddressMenu";
import {
  type BroadcastAction,
  BroadcastCards,
  BroadcastTable,
} from "@/components/broadcasts/BroadcastList";
import { BroadcastPeersDialog } from "@/components/broadcasts/BroadcastPeers";
import {
  CreateDialog,
  DeleteDialog,
  ErrorText,
  KeyNameDialog,
  RegisterDialog,
  SourceDialog,
  StopSourceDialog,
} from "@/components/broadcasts/dialogs";
import { IngestUrls } from "@/components/broadcasts/IngestUrls";
import {
  useBroadcastActions,
  useBroadcastEngineInfo,
  useBroadcasts,
} from "@/components/broadcasts/queries";
import { Section, SectionText } from "@/components/layout/Page";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAddresses } from "@/lib/addresses";
import { sortBroadcasts, useBroadcastSort } from "@/lib/broadcast-sort";
import { type Broadcast, describeError } from "@/lib/broadcasts";
import type { Engine } from "@/lib/engines";

const SECTION_TITLE = "All broadcasts";

type Open =
  | { kind: "create" }
  | { kind: "ingest"; name: string }
  | { kind: Exclude<BroadcastAction, "ingest">; broadcast: Broadcast }
  | null;

export function Notice({
  title,
  children,
  testId,
}: {
  title: string;
  children?: React.ReactNode;
  testId?: string;
}) {
  return (
    <Section title={title} testId={testId}>
      {children ? <SectionText>{children}</SectionText> : null}
    </Section>
  );
}

/** Broadcasts of one engine: list, actions and dialogs. */
export function EngineBroadcasts({ engine }: { engine: Engine }) {
  const list = useBroadcasts(engine.id, engine.reachable);
  const info = useBroadcastEngineInfo(engine.id, engine.reachable);
  const addresses = useAddresses(engine);
  // The dashboard proxies no RTMP or SRT, and refuses a PUT from outside its own pages.
  const ingestBase =
    addresses && addresses.selected.kind !== "dashboard"
      ? addresses.selected.base
      : engine.publicUrl;
  const actions = useBroadcastActions(engine.id);
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const { sort, toggle, set } = useBroadcastSort();

  if (!engine.reachable) {
    return (
      <Notice title="Engine unreachable" testId="broadcasts-unreachable">
        The dashboard can't reach {engine.name}, so its broadcasts are unknown.
      </Notice>
    );
  }
  if (info.data?.broadcasts === false || list.data?.kind === "disabled") {
    return (
      <Notice title="Broadcasting is turned off on this engine" testId="broadcasts-disabled">
        {engine.name} runs without broadcasting, so there is nothing to show or create here.
      </Notice>
    );
  }
  if (list.data?.kind === "unsupported") {
    return (
      <Notice title="This engine can't list broadcasts" testId="broadcasts-unsupported">
        {engine.name}
        {engine.version ? ` (${engine.version})` : ""} predates GET /broadcasts. Update the engine
        to manage its broadcasts here.
      </Notice>
    );
  }
  if (list.isPending) {
    return (
      <Section title={SECTION_TITLE}>
        <SectionText>Loading broadcasts…</SectionText>
      </Section>
    );
  }
  if (list.error) {
    return (
      <Section
        title={SECTION_TITLE}
        actions={
          <Button variant="outline" size="sm" onClick={() => void list.refetch()}>
            Retry
          </Button>
        }
      >
        <div className="py-4">
          <ErrorText>Couldn't load broadcasts: {describeError(list.error)}</ErrorText>
        </div>
      </Section>
    );
  }

  const broadcasts = list.data?.kind === "ok" ? list.data.broadcasts : [];
  const onAction = (action: BroadcastAction, broadcast: Broadcast) =>
    setOpen(
      action === "ingest" ? { kind: "ingest", name: broadcast.name } : { kind: action, broadcast },
    );

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Section
        title={SECTION_TITLE}
        count={broadcasts.length}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOpen({ kind: "ingest", name: "<name>" })}
            >
              <RadioIcon />
              Ingest URLs
            </Button>
            <Button size="sm" onClick={() => setOpen({ kind: "create" })}>
              <PlusIcon />
              New broadcast
            </Button>
          </>
        }
      >
        {broadcasts.length === 0 ? (
          <div data-testid="broadcasts-empty">
            <SectionText>
              No broadcasts yet. Create one, or start publishing to a name over RTMP, SRT or HTTP:
              the first producer creates the broadcast.
            </SectionText>
          </div>
        ) : (
          <div className="@container">
            <BroadcastTable
              broadcasts={sortBroadcasts(broadcasts, sort)}
              onAction={onAction}
              sort={sort}
              onSort={toggle}
            />
            <BroadcastCards
              broadcasts={sortBroadcasts(broadcasts, sort)}
              onAction={onAction}
              sort={sort}
              onSortChange={set}
            />
          </div>
        )}
      </Section>

      <CreateDialog
        open={open?.kind === "create"}
        onOpenChange={(next) => setOpen(next ? { kind: "create" } : null)}
        actions={actions}
        existing={broadcasts.map((item) => item.name)}
        engineLabel={engine.name}
        catalogRegister={info.data?.catalogRegister}
        onCreated={(name) => setOpen({ kind: "ingest", name })}
      />
      {open?.kind === "ingest" ? (
        <Dialog open onOpenChange={(next) => !next && close()}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {open.name === "<name>" ? "Ingest URLs" : `Ingest URLs: ${open.name}`}
              </DialogTitle>
              <DialogDescription>
                {open.name === "<name>"
                  ? "Publish MPEG-TS (or RTMP) to a broadcast name; the first producer creates it. One producer at a time per name."
                  : "Publish to this broadcast with one producer at a time."}
              </DialogDescription>
            </DialogHeader>
            {addresses ? (
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <span className="min-w-0 break-all">
                  Address: <span className="font-mono text-xs">{ingestBase ?? "not set"}</span>
                </span>
                <AddressMenu addresses={addresses} size="sm" />
              </div>
            ) : null}
            {addresses?.selected.kind === "dashboard" ? (
              <p className="text-xs text-muted-foreground">
                {ingestBase
                  ? "Publishers can't go through the dashboard, so these use the engine's public_url."
                  : "Publishers can't go through the dashboard. Pick an address of the engine, or set public_url in the dashboard config."}
              </p>
            ) : null}
            <IngestUrls name={open.name} engine={{ publicUrl: ingestBase }} info={info.data} />
            <DialogFooter>
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
      {open?.kind === "set-source" || open?.kind === "replace-source" ? (
        <SourceDialog
          broadcast={open.broadcast}
          replace={open.kind === "replace-source"}
          onClose={close}
          actions={actions}
        />
      ) : null}
      {open?.kind === "stop-source" ? (
        <StopSourceDialog broadcast={open.broadcast} onClose={close} actions={actions} />
      ) : null}
      {open?.kind === "register" ? (
        <RegisterDialog broadcast={open.broadcast} onClose={close} actions={actions} />
      ) : null}
      {open?.kind === "delete" ? (
        <DeleteDialog broadcast={open.broadcast} onClose={close} actions={actions} />
      ) : null}
      {open?.kind === "peers" ? (
        <BroadcastPeersDialog engineId={engine.id} broadcast={open.broadcast} onClose={close} />
      ) : null}
      {open?.kind === "key-name" ? (
        <KeyNameDialog engineId={engine.id} broadcast={open.broadcast} onClose={close} />
      ) : null}
    </div>
  );
}
