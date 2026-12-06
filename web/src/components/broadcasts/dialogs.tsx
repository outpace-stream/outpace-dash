import { AlertTriangleIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";

import { CopyValue } from "@/components/broadcasts/parts";
import { type useBroadcastActions, useKeyName } from "@/components/broadcasts/queries";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Input } from "@/components/ui/input";
import {
  type Broadcast,
  broadcastNameProblem,
  buildSourceConfig,
  describeError,
  SOURCE_DEFAULTS,
  SOURCE_TIMINGS,
  type SourceForm,
} from "@/lib/broadcasts";

type Actions = ReturnType<typeof useBroadcastActions>;

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}

function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor: string;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

const emptySource: SourceForm = {
  url: "",
  connectTimeoutSecs: "",
  readTimeoutSecs: "",
  reconnectInitialSecs: "",
  reconnectMaxSecs: "",
};

/** Pull source fields: the URL, plus optional timings behind a disclosure. */
function SourceFields({
  form,
  onChange,
  idPrefix,
}: {
  form: SourceForm;
  onChange: (form: SourceForm) => void;
  idPrefix: string;
}) {
  return (
    <>
      <Field
        label="Source URL"
        htmlFor={`${idPrefix}-url`}
        hint="A continuous HTTP(S) MPEG-TS stream. The engine never shows the URL again, so tokens in it stay private."
      >
        <Input
          id={`${idPrefix}-url`}
          name="source-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://source.example.com/live.ts"
          value={form.url}
          onChange={(event) => onChange({ ...form, url: event.target.value })}
        />
      </Field>
      <details className="rounded-md border px-3 py-2 text-sm">
        <summary className="cursor-pointer select-none text-muted-foreground">
          Timeouts and retries
        </summary>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {SOURCE_TIMINGS.map((timing) => (
            <Field
              key={timing.field}
              label={`${timing.label} (s)`}
              htmlFor={`${idPrefix}-${timing.field}`}
              hint={`1 to ${timing.max}, default ${SOURCE_DEFAULTS[timing.field]}`}
            >
              <Input
                id={`${idPrefix}-${timing.field}`}
                inputMode="numeric"
                placeholder={String(SOURCE_DEFAULTS[timing.field])}
                value={form[timing.field] ?? ""}
                onChange={(event) => onChange({ ...form, [timing.field]: event.target.value })}
              />
            </Field>
          ))}
        </div>
      </details>
    </>
  );
}

export function CreateDialog({
  open,
  onOpenChange,
  actions,
  existing,
  engineLabel,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: Actions;
  existing: string[];
  engineLabel: string;
  onCreated: (name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [withSource, setWithSource] = useState(false);
  const [source, setSource] = useState<SourceForm>(emptySource);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const nameProblem = broadcastNameProblem(name);
  const exists = existing.includes(name);
  const pending = actions.create.isPending || actions.setSource.isPending;
  const error = actions.create.error ?? actions.setSource.error;

  const reset = () => {
    setName("");
    setTouched(false);
    setWithSource(false);
    setSource(emptySource);
    setSourceError(null);
    actions.create.reset();
    actions.setSource.reset();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (nameProblem) return;
    const done = () => {
      reset();
      onCreated(name);
    };
    if (withSource) {
      const built = buildSourceConfig(source);
      setSourceError(built.error);
      if (!built.config) return;
      // Attaching a source creates the identity on first use.
      actions.setSource.mutate({ name, config: built.config, replace: false }, { onSuccess: done });
    } else {
      actions.create.mutate(name, { onSuccess: done });
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>New broadcast</DialogTitle>
            <DialogDescription>
              Creates a signing identity and content id on {engineLabel}. Feed it later over RTMP,
              SRT or HTTP, or attach a pull source now.
            </DialogDescription>
          </DialogHeader>
          <Field
            label="Name"
            htmlFor={`${id}-name`}
            error={touched ? nameProblem : null}
            hint={
              exists
                ? "A broadcast with this name exists; this resumes its identity."
                : "1 to 64 letters, digits, dots, underscores or dashes. Used in ingest URLs."
            }
          >
            <Input
              id={`${id}-name`}
              autoComplete="off"
              spellCheck={false}
              placeholder="my-channel"
              value={name}
              aria-invalid={touched && nameProblem !== null}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setTouched(true)}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-primary"
              checked={withSource}
              onChange={(event) => setWithSource(event.target.checked)}
            />
            Attach an HTTP pull source
          </label>
          {withSource ? (
            <SourceFields form={source} onChange={setSource} idPrefix={`${id}-source`} />
          ) : null}
          <p className="text-xs text-muted-foreground">
            Title, bitrate, piece size, quality, categories and key names come from the engine's
            OUTPACE_BROADCAST_OPTIONS profile for this name, applied when the identity is created.
          </p>
          <ErrorText>{sourceError ?? (error ? describeError(error) : null)}</ErrorText>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function SourceDialog({
  broadcast,
  replace,
  onClose,
  actions,
}: {
  broadcast: Broadcast;
  replace: boolean;
  onClose: () => void;
  actions: Actions;
}) {
  const id = useId();
  const [form, setForm] = useState<SourceForm>(emptySource);
  const [formError, setFormError] = useState<string | null>(null);
  const mutation = actions.setSource;

  const close = () => {
    mutation.reset();
    onClose();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const built = buildSourceConfig(form);
    setFormError(built.error);
    if (!built.config) return;
    mutation.mutate({ name: broadcast.name, config: built.config, replace }, { onSuccess: close });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>
              {replace ? "Replace pull source" : "Set pull source"}: {broadcast.name}
            </DialogTitle>
            <DialogDescription>
              {replace
                ? "The current source is stopped first, then the new one is attached. The identity and content id stay the same."
                : "The engine pulls this stream and reconnects on its own when it drops."}
            </DialogDescription>
          </DialogHeader>
          {broadcast.ingest && broadcast.ingest !== "pull" ? (
            <p className="rounded-md border border-warning/30 bg-warning/10 p-2 text-xs text-warning">
              Another producer is feeding this broadcast. The engine refuses a second one until it
              stops.
            </p>
          ) : null}
          <SourceFields form={form} onChange={setForm} idPrefix={id} />
          <p className="text-xs text-muted-foreground">
            Accepted means attached, not healthy: watch the source pill for its state. Sources
            attached here are forgotten when the engine restarts.
          </p>
          <ErrorText>
            {formError ?? (mutation.error ? describeError(mutation.error) : null)}
          </ErrorText>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? "Attaching…" : replace ? "Replace source" : "Attach source"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function StopSourceDialog({
  broadcast,
  onClose,
  actions,
}: {
  broadcast: Broadcast;
  onClose: () => void;
  actions: Actions;
}) {
  const mutation = actions.stopSource;
  const close = () => {
    mutation.reset();
    onClose();
  };
  return (
    <AlertDialog open onOpenChange={(open) => !open && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Stop the pull source of {broadcast.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            The engine stops pulling. The broadcast, its identity and content id stay. A source
            declared in OUTPACE_BROADCAST_SOURCES comes back when the engine restarts.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ErrorText>{mutation.error ? describeError(mutation.error) : null}</ErrorText>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            disabled={mutation.isPending}
            onClick={() => mutation.mutate(broadcast.name, { onSuccess: close })}
          >
            {mutation.isPending ? "Stopping…" : "Stop source"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-2 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
      <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function RegisterDialog({
  broadcast,
  onClose,
  actions,
}: {
  broadcast: Broadcast;
  onClose: () => void;
  actions: Actions;
}) {
  const mutation = actions.register;
  const close = () => {
    mutation.reset();
    onClose();
  };
  const result = mutation.data;
  return (
    <AlertDialog open onOpenChange={(open) => !open && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Register {broadcast.name} in the AceStream catalog?</AlertDialogTitle>
          <AlertDialogDescription>
            Stock AceStream clients can then play it by its catalog acestream:// link.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {result ? (
          result.catalogContentId ? (
            <div className="flex min-w-0 flex-col gap-1.5 text-sm">
              <p>Registered. Catalog content id:</p>
              <CopyValue value={result.catalogContentId} label="Copy catalog content id" />
            </div>
          ) : (
            <p className="text-sm">
              Registration saved. It runs while the broadcast announces; the catalog id appears in
              the list once the catalog assigns it.
            </p>
          )
        ) : (
          <Warning>
            <p className="font-medium">This can't be undone.</p>
            <p className="mt-1">
              The broadcast's descriptor, including its trackers and public key, is published to the
              AceStream catalog operator and becomes discoverable by its catalog id. There is no
              unregister: the only way to clear the choice is to delete the broadcast, which also
              discards its identity.
            </p>
          </Warning>
        )}
        <ErrorText>{mutation.error ? describeError(mutation.error) : null}</ErrorText>
        <AlertDialogFooter>
          {result ? (
            <Button onClick={close}>Done</Button>
          ) : (
            <>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button
                variant="destructive"
                disabled={mutation.isPending}
                onClick={() => mutation.mutate(broadcast.name)}
              >
                {mutation.isPending ? "Registering…" : "Register permanently"}
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function DeleteDialog({
  broadcast,
  onClose,
  actions,
}: {
  broadcast: Broadcast;
  onClose: () => void;
  actions: Actions;
}) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const mutation = actions.remove;
  const close = () => {
    mutation.reset();
    onClose();
  };
  return (
    <AlertDialog open onOpenChange={(open) => !open && close()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {broadcast.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Stops every producer and announcement for this broadcast.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Warning>
          <p className="font-medium">The identity is deleted permanently.</p>
          <p className="mt-1">
            Its signing key, content id and saved catalog registration are gone. Viewers' links stop
            working; creating the name again makes a new identity with a new content id.
          </p>
        </Warning>
        <Field label={`Type ${broadcast.name} to confirm`} htmlFor={`${id}-confirm`}>
          <Input
            id={`${id}-confirm`}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
        <ErrorText>{mutation.error ? describeError(mutation.error) : null}</ErrorText>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={typed !== broadcast.name || mutation.isPending}
            onClick={() => mutation.mutate(broadcast.name, { onSuccess: close })}
          >
            {mutation.isPending ? "Deleting…" : "Delete permanently"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function formatTime(seconds: number | null): string {
  if (seconds === null) return "never";
  return new Date(seconds * 1000).toLocaleString();
}

export function KeyNameDialog({
  engineId,
  broadcast,
  onClose,
}: {
  engineId: string;
  broadcast: Broadcast;
  onClose: () => void;
}) {
  const query = useKeyName(engineId, broadcast.name, true);
  const status = query.data;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Key name: {broadcast.name}</DialogTitle>
          <DialogDescription>
            A stream name this engine owns, published in the DHT. It survives restarts and
            recreating the broadcast.
          </DialogDescription>
        </DialogHeader>
        {query.isPending ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {query.error ? <ErrorText>{describeError(query.error)}</ErrorText> : null}
        {status ? (
          <div className="flex min-w-0 flex-col gap-3 text-sm">
            <CopyValue value={status.keyName} label="Copy key name" />
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-muted-foreground">Publishing</dt>
              <dd>{status.publishing ? "Yes" : "No"}</dd>
              <dt className="text-muted-foreground">Last published</dt>
              <dd>{formatTime(status.publishedAt)}</dd>
              <dt className="text-muted-foreground">Acknowledged by</dt>
              <dd>{status.acknowledged === null ? "-" : `${status.acknowledged} DHT nodes`}</dd>
              <dt className="text-muted-foreground">Error</dt>
              <dd className={status.error ? "text-destructive" : undefined}>
                {status.error ?? "None"}
              </dd>
            </dl>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Refresh
          </Button>
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
