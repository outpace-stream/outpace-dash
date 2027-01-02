import { Link } from "@tanstack/react-router";
import { Cast } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Notice } from "@/components/layout/Notice";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { AddressSelect } from "./AddressSelect";
import { playFailure, useCastPlay } from "./api";
import {
  CastOffNotice,
  CastUnsupportedNotice,
  Discovered,
  RefreshTargets,
  targetDetail,
  useCastGate,
} from "./parts";

/** The stream to cast: which engine runs it, and its native network and id. */
export interface CastSubject {
  engineId: string;
  engineName: string;
  network: string;
  id: string;
  name: string;
}

function Picker({
  subject,
  onPendingChange,
}: {
  subject: CastSubject;
  onPendingChange: (pending: boolean) => void;
}) {
  const gate = useCastGate(subject.engineId);
  const play = useCastPlay(subject.engineId);
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const data = gate.targets.data;
  const playPending = play.isPending;
  useEffect(() => {
    onPendingChange(playPending);
  }, [playPending, onPendingChange]);
  useEffect(() => () => onPendingChange(false), [onPendingChange]);

  if (gate.off) return <CastOffNotice />;
  if (gate.loading) return <Notice>Looking for renderers…</Notice>;
  if (gate.unsupported) return <CastUnsupportedNotice />;

  let list: ReactNode;
  if (gate.targets.isError) {
    list = (
      <Notice tone="bad" role="alert">
        {gate.targets.error.message}
      </Notice>
    );
  } else if (!data || data.targets.length === 0) {
    list = <Notice>No renderers found on this engine's network. Refresh searches again.</Notice>;
  } else {
    list = (
      <ul aria-label="Renderers" className="flex min-w-0 flex-col gap-1.5">
        {data.targets.map((target) => {
          const detail = targetDetail(target);
          const pending = play.isPending && play.variables?.targetId === target.id;
          return (
            <li key={target.id}>
              <Button
                type="button"
                variant="outline"
                className="h-auto w-full min-w-0 justify-start py-2 text-left whitespace-normal"
                disabled={play.isPending}
                aria-busy={pending || undefined}
                aria-label={pending ? `Casting to ${target.name}…` : `Cast to ${target.name}`}
                onClick={() =>
                  play.mutate({
                    targetId: target.id,
                    network: subject.network,
                    id: subject.id,
                    baseUrl,
                  })
                }
              >
                <Cast aria-hidden />
                <span className="flex min-w-0 flex-col">
                  <span className="break-words">{pending ? "Casting…" : target.name}</span>
                  {detail ? (
                    <span className="break-all text-xs font-normal text-muted-foreground">
                      {detail}
                    </span>
                  ) : null}
                </span>
              </Button>
            </li>
          );
        })}
      </ul>
    );
  }

  const chosen = play.isSuccess
    ? (data?.targets.find((item) => item.id === play.data.target)?.name ?? play.data.target)
    : null;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        {data ? <Discovered data={data} /> : <span />}
        <RefreshTargets engineId={subject.engineId} />
      </div>
      {list}
      <AddressSelect
        engineId={subject.engineId}
        value={baseUrl}
        onChange={setBaseUrl}
        disabled={play.isPending}
      />
      {play.isPending ? (
        <Notice role="status">
          Waiting for the engine to start the stream on the renderer. This can take a while for a
          cold stream; the dialog stays open until it answers.
        </Notice>
      ) : play.isSuccess ? (
        <Notice role="status">
          Casting to {chosen}.{" "}
          <Link
            to="/cast"
            search={{ engine: subject.engineId }}
            className="text-primary underline-offset-4 hover:underline"
          >
            Open Cast devices
          </Link>{" "}
          to follow or stop it.
        </Notice>
      ) : play.isError ? (
        <Notice tone="bad" role="alert">
          Cast failed: {playFailure(play.error)}
        </Notice>
      ) : null}
    </div>
  );
}

/**
 * Picks a renderer on the stream's own engine and casts the stream to it. The engine hands the
 * renderer its own stream URL, on the address the viewer picked if any.
 */
export function CastDialog({
  subject,
  onClose,
}: {
  subject: CastSubject | null;
  onClose: () => void;
}) {
  // A play in flight keeps the dialog open, so its answer (or failure) is not lost.
  const [pending, setPending] = useState(false);
  return (
    <Dialog
      open={subject !== null}
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>Cast {subject?.name}</DialogTitle>
          <DialogDescription>
            Pick a renderer on {subject?.engineName}'s network. The engine streams to it directly.
          </DialogDescription>
        </DialogHeader>
        {/* Keyed so a new subject starts without the previous attempt's result. */}
        {subject ? (
          <Picker
            key={`${subject.engineId}/${subject.network}/${subject.id}`}
            subject={subject}
            onPendingChange={setPending}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
