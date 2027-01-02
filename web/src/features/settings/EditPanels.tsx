import { Save, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Notice } from "@/components/layout/Notice";
import { Pill } from "@/components/Pill";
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

import { cn } from "@/lib/utils";

import { parseInput, shadowSource, skipReason } from "./edit";
import { displayValue, type PropertiesSnapshot, type Property, reportsApplies } from "./model";
import type { SettingsEditor } from "./useSettingsEditor";

/**
 * The editor's page-level parts: the review bar that collects a batch (count, Discard, Apply),
 * the answer of the last Apply, the explanation for pending changes, and Save to config file.
 */

/** Longest list of changed properties a conflict notice shows before "and N more". */
const MAX_LISTED = 12;

function Dismiss({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="-my-1 -mr-1 size-7 shrink-0 text-muted-foreground"
      aria-label={label}
      onClick={onClick}
    >
      <X className="size-3.5" />
    </Button>
  );
}

function Paths({ paths }: { paths: string[] }) {
  return (
    <>
      {paths.map((path, index) => (
        <span key={path}>
          {index > 0 ? ", " : null}
          <code className="font-mono text-xs">{path}</code>
        </span>
      ))}
    </>
  );
}

/**
 * Pending changes, in words: what keeps them from running, and what a restart does to them.
 * Today every pending change waits for a restart, whatever its planned class; a change to a
 * property that applies now is pending only while it is held behind one of them.
 */
export function pendingExplanation(needsReload: boolean, held = false): string {
  return [
    needsReload
      ? "They take effect when the engine reloads or restarts."
      : "They take effect when the engine restarts.",
    ...(held
      ? [
          "A change marked now that is held waits for the pending change it needs, so it applies at that restart too.",
        ]
      : []),
    "The dashboard cannot restart or reload the engine.",
    "A restart drops values set through the API unless they are saved to the config file, and a value from the environment or --set wins over the file after the restart.",
  ].join(" ");
}

export function PendingNotice({ snapshot }: { snapshot: PropertiesSnapshot }) {
  const { reload, restart } = snapshot.pending;
  const total = reload.length + restart.length;
  if (total === 0) return null;
  return (
    <Notice tone="warn">
      <span data-testid="pending-notice">
        {total === 1 ? "1 change is" : `${total} changes are`} kept but not running yet (marked{" "}
        <em>pending</em>).{" "}
        {pendingExplanation(
          reload.length > 0,
          snapshot.properties.some((property) => (property.pending?.blockedBy.length ?? 0) > 0),
        )}
      </span>
    </Notice>
  );
}

/**
 * An engine from before `meta.applies` does not say which changes apply at once, so the rows
 * carry no now or restart tag; say why, and where the planned class is.
 */
export function AppliesUnknownNotice({ snapshot }: { snapshot: PropertiesSnapshot }) {
  if (snapshot.properties.length === 0 || reportsApplies(snapshot)) return null;
  return (
    <Notice>
      <span data-testid="applies-unknown">
        This engine version does not report which changes apply at once and which need a restart.
        After Apply, the answer lists which changes are running and which are pending. Expand a row
        to see its planned class.
      </span>
    </Notice>
  );
}

function draftText(property: Property | undefined, editor: SettingsEditor, path: string): string {
  const draft = editor.drafts.get(path);
  if (!property || !draft) return "";
  if (draft.op === "unset") return property.meta?.secret ? "clear" : "reset to the next layer";
  if (property.meta?.secret) return "new secret value";
  const parsed = parseInput(property.meta, draft.input);
  if (!parsed.ok) return "invalid";
  return displayValue(
    { value: parsed.value, set: null, keys: null },
    { path, type: property.meta?.type, unit: property.meta?.unit },
  ).text;
}

/** Sticky bar while a batch is open: count, review list, errors, Discard and Apply. */
export function ReviewBar({
  editor,
  snapshot,
}: {
  editor: SettingsEditor;
  snapshot: PropertiesSnapshot;
}) {
  const count = editor.changed.length;
  const result = editor.applyResult;
  const engineErrors = result?.kind === "invalid" ? result.errors : [];
  if (count === 0 && engineErrors.length === 0) return null;
  const properties = new Map(snapshot.properties.map((property) => [property.path, property]));
  const blocked = editor.clientErrors.size > 0;
  const errorLines: Array<{ key: string; paths: string[]; message: string }> = [];
  for (const [path, message] of editor.clientErrors) {
    errorLines.push({ key: `client:${path}`, paths: [path], message });
  }
  engineErrors.forEach((error, index) => {
    errorLines.push({ key: `engine:${index}`, paths: error.paths, message: error.message });
  });
  return (
    <section
      aria-label="Unapplied changes"
      data-testid="review-bar"
      className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex min-w-0 flex-col gap-2 rounded-lg border border-primary/40 bg-card px-3 py-2 shadow-lg md:bottom-0"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 text-sm" aria-live="polite">
          <span className="font-medium">{count === 1 ? "1 change" : `${count} changes`}</span>{" "}
          <span className="text-muted-foreground">not applied yet</span>
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={editor.discard}
            disabled={editor.applying}
          >
            Discard
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void editor.submit()}
            disabled={editor.applying || blocked || count === 0}
            title={blocked ? "Fix the marked values first" : undefined}
          >
            {editor.applying ? "Applying…" : "Apply"}
          </Button>
        </div>
      </div>
      {count > 0 ? (
        <details className="min-w-0 text-xs">
          <summary className="cursor-pointer text-muted-foreground">Review changes</summary>
          <ul className="mt-1 flex min-w-0 flex-col gap-0.5" aria-label="Changes to apply">
            {editor.changed.map((path) => (
              <li key={path} className="min-w-0 [overflow-wrap:anywhere]">
                <code className="font-mono">{path}</code>
                <span className="text-muted-foreground">: </span>
                {draftText(properties.get(path), editor, path)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {errorLines.length > 0 ? (
        <ul className="flex min-w-0 flex-col gap-0.5 text-xs" aria-label="Errors">
          {errorLines.map((line) => (
            <li key={line.key} className="min-w-0 text-destructive [overflow-wrap:anywhere]">
              {line.paths.length > 0 ? (
                <>
                  <Paths paths={line.paths} />:{" "}
                </>
              ) : null}
              {line.message}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ResultFrame({
  tone,
  children,
  onDismiss,
  testId,
}: {
  tone: "info" | "warn" | "bad";
  children: ReactNode;
  onDismiss: () => void;
  testId: string;
}) {
  return (
    <Notice tone={tone} role={tone === "info" ? "status" : "alert"}>
      <div className="flex min-w-0 items-start gap-2" data-testid={testId}>
        <div className="flex min-w-0 flex-1 flex-col gap-1">{children}</div>
        <Dismiss onClick={onDismiss} label="Dismiss" />
      </div>
    </Notice>
  );
}

/** The answer of the last Apply. */
export function ApplyResultNotice({ editor }: { editor: SettingsEditor }) {
  const result = editor.applyResult;
  if (!result) return null;
  switch (result.kind) {
    case "applied": {
      const { applied, pending, unchanged } = result.outcome;
      const held = pending.filter((entry) => entry.blockedBy.length > 0);
      const restart = pending.filter((entry) => entry.blockedBy.length === 0);
      const changed = applied.length + pending.length;
      return (
        <ResultFrame tone="info" onDismiss={editor.dismissApplyResult} testId="apply-result">
          <p>
            {changed === 0
              ? "Nothing changed"
              : applied.length === 0
                ? "Changes kept, none running yet"
                : pending.length === 0
                  ? "Changes applied"
                  : "Changes kept, some running now"}
            {result.outcome.revision !== null ? ` (revision ${result.outcome.revision})` : ""}.
          </p>
          {applied.length > 0 ? (
            <p>
              Applied now, running: <Paths paths={applied.map((entry) => entry.path)} />.
            </p>
          ) : null}
          {restart.length > 0 ? (
            <p>
              Needs restart, kept as pending: <Paths paths={restart.map((entry) => entry.path)} />.
            </p>
          ) : null}
          {held.map((entry) => (
            <p key={entry.path}>
              Held, pending: <code className="font-mono text-xs">{entry.path}</code> waits for{" "}
              <Paths paths={entry.blockedBy} />, so it applies at the next restart.
            </p>
          ))}
          {unchanged.length > 0 ? (
            <p>
              Already set, unchanged: <Paths paths={unchanged} />.
            </p>
          ) : null}
        </ResultFrame>
      );
    }
    case "conflict": {
      const drafted = new Set(result.drafted);
      const listed = result.changes.slice(0, MAX_LISTED);
      return (
        <ResultFrame tone="warn" onDismiss={editor.dismissApplyResult} testId="apply-conflict">
          <p>
            Someone else changed this engine's properties while you were editing, so nothing was
            applied. Your changes are kept; check what changed, then Apply again.
          </p>
          {listed.length > 0 ? (
            <ul className="flex min-w-0 flex-col gap-0.5 text-xs" aria-label="Changed meanwhile">
              {listed.map((change) => (
                <li key={change.path} className="min-w-0 [overflow-wrap:anywhere]">
                  <code className="font-mono">{change.path}</code>: {change.before} to{" "}
                  {change.after}
                  {drafted.has(change.path) ? (
                    <span className="font-medium text-warning"> (you are changing this too)</span>
                  ) : null}
                </li>
              ))}
              {result.changes.length > listed.length ? (
                <li className="text-muted-foreground">
                  and {result.changes.length - listed.length} more
                </li>
              ) : null}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">
              No value differs from what this page showed; Apply again to retry.
            </p>
          )}
        </ResultFrame>
      );
    }
    case "invalid":
      return (
        <ResultFrame tone="bad" onDismiss={editor.dismissApplyResult} testId="apply-invalid">
          <p>
            The engine refused the changes, so nothing was applied. The errors are marked below.
          </p>
        </ResultFrame>
      );
    default:
      return (
        <ResultFrame tone="bad" onDismiss={editor.dismissApplyResult} testId="apply-failed">
          <p>Nothing was applied: {result.message}</p>
        </ResultFrame>
      );
  }
}

/** Unsaved API values, and which of them env or `--set` will still override after a restart. */
function unsaved(snapshot: PropertiesSnapshot) {
  const list = snapshot.properties.filter(
    (property) => property.source?.layer === "api" && !property.saved,
  );
  const shadowed = list.flatMap((property) => {
    const layer = property.layers.find(
      (item) => item.source.layer === "env" || item.source.layer === "cli",
    );
    return layer ? [{ path: property.path, by: layer.source.raw }] : [];
  });
  return { count: list.length, shadowed };
}

/** "Save to config file", its confirmation, and its answer. */
export function SaveAction({
  editor,
  snapshot,
}: {
  editor: SettingsEditor;
  snapshot: PropertiesSnapshot;
}) {
  const [open, setOpen] = useState(false);
  if (!editor.canSave) return null;
  const pending = unsaved(snapshot);
  const draftsOpen = editor.changed.length > 0;
  const path = snapshot.configFile?.path;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7 px-2 text-xs"
        disabled={draftsOpen || editor.saving}
        title={draftsOpen ? "Apply or discard your changes first" : undefined}
        onClick={() => setOpen(true)}
      >
        <Save className="size-3.5" />
        {editor.saving ? "Saving…" : "Save to config file"}
        {pending.count > 0 ? (
          <Pill tone="warn" className="px-1.5 py-0">
            {pending.count}
          </Pill>
        ) : null}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Save to the config file?</AlertDialogTitle>
            <AlertDialogDescription>
              The engine writes the values set through the API, and those already in the file, to{" "}
              {path ? <code className="font-mono break-all">{path}</code> : "its config file"}. It
              keeps comments and layout. Saving applies nothing and restarts nothing.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {pending.shadowed.length > 0 ? (
            <div className="min-w-0 text-sm text-warning" data-testid="save-shadow-preview">
              Also set by the environment or --set, which win over the file after a restart:{" "}
              {pending.shadowed.map((item, index) => (
                <span key={item.path}>
                  {index > 0 ? ", " : null}
                  <code className="font-mono text-xs [overflow-wrap:anywhere]">{item.path}</code>
                </span>
              ))}
              .
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              type="button"
              onClick={() => {
                setOpen(false);
                void editor.save(false);
              }}
            >
              Save
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function SaveResultNotice({ editor }: { editor: SettingsEditor }) {
  const result = editor.saveResult;
  if (editor.saveUnsupported) {
    return (
      <Notice>
        <span data-testid="save-unsupported">
          This engine version cannot save properties to its config file. Values set here last until
          the engine restarts; put settings you want to keep in the config file, the environment or
          --set.
        </span>
      </Notice>
    );
  }
  if (!result) return null;
  if (result.kind === "file-changed") {
    return (
      <ResultFrame tone="warn" onDismiss={editor.dismissSaveResult} testId="save-file-changed">
        <p>
          The config file changed on disk since the engine read it, so nothing was saved. Saving
          anyway replaces those edits with the engine's values.
        </p>
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void editor.save(true)}
            disabled={editor.saving}
          >
            Save anyway
          </Button>
        </div>
      </ResultFrame>
    );
  }
  if (result.kind === "failed") {
    return (
      <ResultFrame tone="bad" onDismiss={editor.dismissSaveResult} testId="save-failed">
        <p>Not saved: {result.message}</p>
      </ResultFrame>
    );
  }
  const { outcome, warning } = result;
  const tone = warning || outcome.shadowed.length > 0 ? "warn" : "info";
  return (
    <ResultFrame tone={tone} onDismiss={editor.dismissSaveResult} testId="save-result">
      <p>
        {outcome.written.length === 1
          ? "Saved 1 property"
          : `Saved ${outcome.written.length} properties`}
        {outcome.path ? (
          <>
            {" "}
            to <code className="font-mono text-xs [overflow-wrap:anywhere]">{outcome.path}</code>
          </>
        ) : null}
        .
      </p>
      {warning ? <p>{warning}</p> : null}
      {outcome.removed.length > 0 ? (
        <p>
          Removed from the file: <Paths paths={outcome.removed} />.
        </p>
      ) : null}
      {outcome.shadowed.length > 0 ? (
        <ul className={cn("flex min-w-0 flex-col gap-0.5")} aria-label="Shadowed values">
          {outcome.shadowed.map((item) => (
            <li key={item.path} className="min-w-0 [overflow-wrap:anywhere]">
              <code className="font-mono text-xs">{item.path}</code> is saved, but{" "}
              {shadowSource(item.by)} still wins over the file after a restart.
            </li>
          ))}
        </ul>
      ) : null}
      {outcome.skipped.length > 0 ? (
        <p>
          Not written:{" "}
          {outcome.skipped.map((item, index) => (
            <span key={item.path}>
              {index > 0 ? "; " : null}
              <code className="font-mono text-xs">{item.path}</code> ({skipReason(item.reason)})
            </span>
          ))}
          .
        </p>
      ) : null}
    </ResultFrame>
  );
}
