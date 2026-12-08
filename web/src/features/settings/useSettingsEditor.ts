import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

import { EngineRequestError, engineRequest, opsKeys } from "@/features/ops/api";

import {
  buildPatch,
  changedPaths,
  conflictRevision,
  type Draft,
  diffSnapshots,
  errorsByPath,
  type FieldError,
  type PatchOutcome,
  type PropertyChange,
  parseFieldErrors,
  parsePatchOutcome,
  parseSaveOutcome,
  type SaveOutcome,
} from "./edit";
import type { PropertiesSnapshot, Property } from "./model";

/** Where a property write goes (engine design section 4.3). */
export const PATCH_ROUTE = "/properties";
/** Saving to the config file (engine design section 4.4). */
export const SAVE_ROUTE = "/properties/save";

/** What the last Apply answered, shown until the next edit. */
export type ApplyResult =
  | { kind: "applied"; outcome: PatchOutcome }
  | { kind: "conflict"; changes: PropertyChange[]; drafted: string[] }
  | { kind: "invalid"; errors: FieldError[] }
  | { kind: "failed"; message: string };

export type SaveResult =
  | { kind: "saved"; outcome: SaveOutcome; warning: string | null }
  | { kind: "file-changed" }
  | { kind: "failed"; message: string };

interface DraftState {
  engineId: string | null;
  /** The revision the drafts were made against, sent as `if_revision`. */
  baseRevision: number | null;
  /** The read the drafts were made against, to show what changed on a conflict. */
  base: PropertiesSnapshot | null;
  drafts: Map<string, Draft>;
}

const EMPTY: Map<string, Draft> = new Map();

/** A route this engine version does not have: 404 without an envelope, or 405. */
function isMissingRoute(error: unknown): boolean {
  return (
    error instanceof EngineRequestError &&
    (error.kind === "unsupported" || (error.status === 405 && error.code !== "method_not_allowed"))
  );
}

/**
 * The Settings editor's state for one engine: drafts collected into one batch, Apply as a single
 * `PATCH /properties` with `if_revision`, the answer (applied, pending, per-property errors or a
 * revision conflict with what changed), and Save to the config file. Engines without a write or
 * save route are remembered, so the page falls back to reading only.
 */
export function useSettingsEditor(engineId: string | null, snapshot: PropertiesSnapshot | null) {
  const client = useQueryClient();
  const [state, setState] = useState<DraftState>({
    engineId,
    baseRevision: null,
    base: null,
    drafts: new Map(),
  });
  const [applyResult, setApplyResult] = useState<ApplyResult | null>(null);
  const [saveResult, setSaveResult] = useState<SaveResult | null>(null);
  const [noWrite, setNoWrite] = useState<ReadonlySet<string>>(new Set());
  const [noSave, setNoSave] = useState<ReadonlySet<string>>(new Set());
  const [resultEngine, setResultEngine] = useState(engineId);

  // Drafts and answers never carry over to another engine.
  if (state.engineId !== engineId) {
    setState({ engineId, baseRevision: null, base: null, drafts: new Map() });
  }
  if (resultEngine !== engineId) {
    setResultEngine(engineId);
    setApplyResult(null);
    setSaveResult(null);
  }
  const drafts = state.engineId === engineId ? state.drafts : EMPTY;

  const properties = useMemo(
    () => new Map<string, Property>(snapshot?.properties.map((p) => [p.path, p]) ?? []),
    [snapshot],
  );
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const setDraft = useCallback((path: string, draft: Draft | null) => {
    setState((current) => {
      const next = new Map(current.drafts);
      if (draft === null) next.delete(path);
      else next.set(path, draft);
      if (next.size === 0) return { ...current, baseRevision: null, base: null, drafts: next };
      // The first draft fixes the revision the batch is made against.
      if (current.drafts.size === 0) {
        const base = snapshotRef.current;
        return { ...current, baseRevision: base?.revision ?? null, base, drafts: next };
      }
      return { ...current, drafts: next };
    });
    setApplyResult((result) => {
      if (result?.kind === "applied") return null;
      // Editing a refused value retires the engine's errors about it.
      if (result?.kind === "invalid") {
        const errors = result.errors.filter((error) => !error.paths.includes(path));
        return errors.length === 0 ? null : { kind: "invalid", errors };
      }
      return result;
    });
  }, []);

  const discard = useCallback(() => {
    setState((current) => ({ ...current, baseRevision: null, base: null, drafts: new Map() }));
    setApplyResult(null);
  }, []);

  const propertiesKey = opsKeys.route(engineId ?? "", "/properties?meta=true&layers=true");

  const refetch = useCallback(async (): Promise<PropertiesSnapshot | null> => {
    await client.invalidateQueries({ queryKey: propertiesKey, refetchType: "all" });
    const data = client.getQueryData<PropertiesSnapshot>(propertiesKey);
    return data ?? null;
  }, [client, propertiesKey]);

  const apply = useMutation({
    mutationFn: async (input: { engineId: string; body: unknown }) =>
      engineRequest(input.engineId, PATCH_ROUTE, { method: "PATCH", json: input.body }),
  });

  const changed = useMemo(() => changedPaths(drafts, properties), [drafts, properties]);
  const built = useMemo(
    () => buildPatch(drafts, properties, state.baseRevision),
    [drafts, properties, state.baseRevision],
  );

  const submit = useCallback(async () => {
    if (!engineId || built.paths.length === 0 || built.errors.size > 0) return;
    const before = state.base ?? snapshotRef.current;
    const submitted = drafts;
    try {
      const body = await apply.mutateAsync({ engineId, body: built.body });
      const outcome = parsePatchOutcome(body);
      // Drop what was sent; an edit made while the request ran stays, now based on the
      // revision this write produced.
      setState((current) => {
        const next = new Map(current.drafts);
        for (const [path, draft] of submitted) if (next.get(path) === draft) next.delete(path);
        return next.size === 0
          ? { ...current, baseRevision: null, base: null, drafts: next }
          : { ...current, baseRevision: outcome.revision ?? current.baseRevision, drafts: next };
      });
      setApplyResult({ kind: "applied", outcome });
      setSaveResult(null);
      // The variables hold any secret just sent: do not keep them in the mutation cache.
      apply.reset();
      const after = await refetch();
      setState((current) => (current.drafts.size > 0 ? { ...current, base: after } : current));
      // `GET /engine` recomputes features and the config summary on every revision.
      await client.invalidateQueries({ queryKey: opsKeys.route(engineId, "/engine") });
    } catch (error) {
      if (!(error instanceof EngineRequestError)) {
        setApplyResult({ kind: "failed", message: String(error) });
        return;
      }
      if (isMissingRoute(error)) {
        setNoWrite((set) => new Set(set).add(engineId));
        return;
      }
      if (error.status === 409 && error.code === "revision_conflict") {
        const after = await refetch();
        const revision = after?.revision ?? conflictRevision(error.body);
        const changes = before && after ? diffSnapshots(before, after) : [];
        setState((current) => ({ ...current, baseRevision: revision, base: after ?? before }));
        setApplyResult({ kind: "conflict", changes, drafted: [...submitted.keys()] });
        return;
      }
      const errors = parseFieldErrors(error.body);
      if (errors.length > 0) {
        setApplyResult({ kind: "invalid", errors });
        return;
      }
      setApplyResult({ kind: "failed", message: error.message });
    }
  }, [apply, built, client, drafts, engineId, refetch, state.base]);

  const save = useMutation({
    mutationFn: async (input: { engineId: string; force: boolean }) =>
      engineRequest(input.engineId, SAVE_ROUTE, {
        method: "POST",
        json: input.force ? { force: true } : {},
      }),
  });

  const runSave = useCallback(
    async (force: boolean) => {
      if (!engineId) return;
      try {
        const body = await save.mutateAsync({ engineId, force });
        const outcome = parseSaveOutcome(body) ?? {
          path: null,
          written: [],
          removed: [],
          skipped: [],
          shadowed: [],
        };
        setSaveResult({ kind: "saved", outcome, warning: null });
      } catch (error) {
        if (!(error instanceof EngineRequestError)) {
          setSaveResult({ kind: "failed", message: String(error) });
          return;
        }
        if (isMissingRoute(error)) {
          setNoSave((set) => new Set(set).add(engineId));
          return;
        }
        if (error.code === "config_file_changed") {
          setSaveResult({ kind: "file-changed" });
          return;
        }
        // Written, but not confirmed on disk: the engine treats it as saved.
        const partial = parseSaveOutcome(error.body);
        if (partial) {
          setSaveResult({ kind: "saved", outcome: partial, warning: error.message });
        } else {
          setSaveResult({ kind: "failed", message: error.message });
        }
      }
      await refetch();
    },
    [engineId, refetch, save],
  );

  const errors = useMemo(() => {
    const byPath = new Map<string, string[]>();
    for (const [path, message] of built.errors) byPath.set(path, [message]);
    if (applyResult?.kind === "invalid") {
      for (const [path, messages] of errorsByPath(applyResult.errors)) {
        byPath.set(path, [...(byPath.get(path) ?? []), ...messages]);
      }
    }
    return byPath;
  }, [built.errors, applyResult]);

  return {
    engineId,
    drafts,
    setDraft,
    discard,
    changed,
    clientErrors: built.errors,
    errors,
    submit,
    applying: apply.isPending,
    applyResult,
    dismissApplyResult: () => setApplyResult(null),
    writable: engineId !== null && snapshot !== null && !noWrite.has(engineId),
    writeUnsupported: engineId !== null && noWrite.has(engineId),
    canSave:
      engineId !== null &&
      snapshot !== null &&
      snapshot.configFile !== null &&
      !noSave.has(engineId),
    saveUnsupported: engineId !== null && noSave.has(engineId),
    save: runSave,
    saving: save.isPending,
    saveResult,
    dismissSaveResult: () => setSaveResult(null),
  };
}

export type SettingsEditor = ReturnType<typeof useSettingsEditor>;

export const SettingsEditorContext = createContext<SettingsEditor | null>(null);

export function useEditorContext(): SettingsEditor | null {
  return useContext(SettingsEditorContext);
}
