import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { type ReactNode, useContext, useId, useMemo, useState } from "react";

import { StatusDot } from "@/components/shell/StatusDot";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  type EngineRequestError,
  engineRequest,
  opsKeys,
  useNavEngineSummary,
} from "@/features/ops/api";
import { Notice, RequestError, StatusPill } from "@/features/ops/components";
import { OpsPage } from "@/features/ops/OpsPage";
import { type Engine, useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";
import type { SettingsSearch } from "@/lib/settings-search";
import { cn } from "@/lib/utils";
import {
  AppliesUnknownNotice,
  ApplyResultNotice,
  PendingNotice,
  ReviewBar,
  SaveAction,
  SaveResultNotice,
} from "./EditPanels";
import { EditableValue } from "./editors";
import {
  groupLabel,
  groupRows,
  matchesFilter,
  type PropertiesSnapshot,
  parseProperties,
  propertyRow,
  type RowGroup,
  type SettingRow,
  summaryRows,
} from "./model";
import { PropertyRow } from "./PropertyRow";
import { type SettingsEditor, SettingsEditorContext, useSettingsEditor } from "./useSettingsEditor";

const ALL = "all";
const DASHBOARD = "dashboard";

export const PROPERTIES_ROUTE = "/properties?meta=true&layers=true";

/** Properties change only through writes and restarts, so they are read once and on focus. */
const PROPERTIES_STALE_MS = 30_000;

/**
 * The first engine release that can edit properties (`PATCH /properties`), named in the
 * read-only notice. `null` until that release is tagged.
 */
export const MIN_EDIT_ENGINE_VERSION: string | null = null;

const renderEditable = (row: SettingRow) => <EditableValue row={row} />;

function EditableRow({ row }: { row: SettingRow }) {
  const editor = useContext(SettingsEditorContext);
  return (
    <PropertyRow
      row={row}
      renderValue={renderEditable}
      wideValue={editor?.writable === true && editor.drafts.has(row.id)}
    />
  );
}

export function useProperties(engineId: string | null) {
  return useQuery({
    queryKey: opsKeys.route(engineId ?? "", PROPERTIES_ROUTE),
    queryFn: async ({ signal }) =>
      parseProperties(await engineRequest(engineId ?? "", PROPERTIES_ROUTE, { signal })),
    enabled: engineId !== null,
    staleTime: PROPERTIES_STALE_MS,
    retry: false,
  });
}

type RowsState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; error: Error }
  | {
      status: "ready";
      mode: "properties" | "summary";
      rows: SettingRow[];
      snapshot: PropertiesSnapshot | null;
    };

/**
 * The selected engine's settings as rows: from `GET /properties`, or, on engines that predate it
 * (404), from the `GET /engine` config summary.
 */
function useSettingRows(engineId: string | null): RowsState {
  const properties = useProperties(engineId);
  const unsupported =
    properties.isError && (properties.error as EngineRequestError).kind === "unsupported";
  const summary = useNavEngineSummary(unsupported ? engineId : null);
  const data = properties.data;
  const propertyRows = useMemo(() => data?.properties.map(propertyRow) ?? [], [data]);
  const fallbackRows = useMemo(
    () => (summary.data ? summaryRows(summary.data) : []),
    [summary.data],
  );
  if (engineId === null) return { status: "idle" };
  if (data) return { status: "ready", mode: "properties", rows: propertyRows, snapshot: data };
  if (properties.isPending) return { status: "loading" };
  if (!unsupported) return { status: "error", error: properties.error as Error };
  if (summary.data) {
    return { status: "ready", mode: "summary", rows: fallbackRows, snapshot: null };
  }
  if (summary.isError) return { status: "error", error: summary.error };
  return { status: "loading" };
}

// ---------------------------------------------------------------------------------------------
// Navigation

interface NavItem {
  id: string;
  label: string;
  count: number;
  /** Number of rows matching the filter, when one is set. */
  matches: number | null;
}

function NavCount({ item }: { item: NavItem }) {
  return (
    <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
      {item.matches === null ? item.count : item.matches}
    </span>
  );
}

function GroupNav({
  engineItems,
  dashboardItem,
  current,
  engineLabel,
}: {
  engineItems: NavItem[];
  dashboardItem: NavItem;
  current: string;
  engineLabel: string;
}) {
  const link = (item: NavItem) => (
    <li key={item.id}>
      <Link
        to="/settings"
        search={(prev: SettingsSearch) => ({
          engine: prev.engine,
          group: item.id === ALL ? undefined : item.id,
        })}
        aria-current={item.id === current ? "page" : undefined}
        data-group={item.id}
        className={cn(
          "flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring",
          item.id === current
            ? "bg-accent font-medium text-foreground"
            : "text-muted-foreground hover:text-foreground",
          item.matches === 0 && item.id !== current && "opacity-50",
        )}
      >
        <span className="min-w-0 truncate">{item.label}</span>
        <NavCount item={item} />
      </Link>
    </li>
  );
  return (
    <nav aria-label="Settings groups" className="hidden w-52 shrink-0 flex-col gap-3 lg:flex">
      <div className="flex flex-col gap-1">
        <h2 className="truncate px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {engineLabel}
        </h2>
        <ul className="flex flex-col">{engineItems.map(link)}</ul>
      </div>
      <div className="flex flex-col gap-1">
        <h2 className="px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          Dashboard
        </h2>
        <ul className="flex flex-col">{link(dashboardItem)}</ul>
      </div>
    </nav>
  );
}

/** Phones and tablets: the same groups in a native select. */
function GroupSelect({
  engineItems,
  dashboardItem,
  current,
  engineLabel,
  onSelect,
}: {
  engineItems: NavItem[];
  dashboardItem: NavItem;
  current: string;
  engineLabel: string;
  onSelect: (group: string) => void;
}) {
  const id = useId();
  const option = (item: NavItem) => (
    <option key={item.id} value={item.id}>
      {item.label} ({item.matches === null ? item.count : item.matches})
    </option>
  );
  return (
    <div className="flex min-w-0 items-center gap-2 lg:hidden">
      <label htmlFor={id} className="shrink-0 text-sm text-muted-foreground">
        Group
      </label>
      <select
        id={id}
        value={current}
        onChange={(event) => onSelect(event.target.value)}
        className="h-9 min-w-0 flex-1 rounded-md border border-input bg-panel2 px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
      >
        {engineItems.length > 0 ? (
          <optgroup label={engineLabel}>{engineItems.map(option)}</optgroup>
        ) : null}
        <optgroup label="Dashboard">{option(dashboardItem)}</optgroup>
      </select>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Engine settings

function GroupCard({ group, children }: { group: RowGroup; children?: ReactNode }) {
  return (
    <Card className="min-w-0 gap-0 py-0" data-testid={`settings-group-${group.id}`}>
      <section aria-labelledby={`settings-${group.id}`} className="@container min-w-0 px-4 py-2.5">
        <header className="flex min-w-0 items-baseline gap-2 border-b pb-2">
          <h2 id={`settings-${group.id}`} className="min-w-0 truncate text-sm font-semibold">
            {group.label}
          </h2>
          <code className="truncate font-mono text-xs text-muted-foreground">{group.id}</code>
          <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
            {group.rows.length}
          </span>
        </header>
        {children}
        <ul className="flex min-w-0 flex-col">
          {group.rows.map((row) => (
            <EditableRow key={row.id} row={row} />
          ))}
        </ul>
      </section>
    </Card>
  );
}

function SnapshotLine({
  snapshot,
  editor,
}: {
  snapshot: PropertiesSnapshot;
  editor: SettingsEditor | null;
}) {
  const file = snapshot.configFile;
  const pending = snapshot.pending.reload.length + snapshot.pending.restart.length;
  return (
    <p
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
      data-testid="settings-snapshot"
    >
      {file ? (
        <span className="min-w-0 [overflow-wrap:anywhere]">
          Config file{" "}
          {file.path ? <code className="font-mono text-foreground">{file.path}</code> : "unknown"}
          {file.exists === false ? " (not created yet)" : null}
          {file.changedOnDisk ? (
            <>
              {" "}
              <StatusPill tone="warn">changed on disk</StatusPill>
            </>
          ) : null}
        </span>
      ) : (
        <span>No config file</span>
      )}
      {pending > 0 ? (
        <StatusPill tone="warn">
          {[
            snapshot.pending.reload.length > 0
              ? `${snapshot.pending.reload.length} pending reload`
              : null,
            snapshot.pending.restart.length > 0
              ? `${snapshot.pending.restart.length} pending restart`
              : null,
          ]
            .filter(Boolean)
            .join(", ")}
        </StatusPill>
      ) : null}
      {snapshot.revision !== null ? <span>Revision {snapshot.revision}</span> : null}
      {editor?.writable ? (
        <span className="ml-auto shrink-0">
          <SaveAction editor={editor} snapshot={snapshot} />
        </span>
      ) : null}
    </p>
  );
}

function FilterBar({
  query,
  onQuery,
  changedOnly,
  onChangedOnly,
  showChanged,
}: {
  query: string;
  onQuery: (value: string) => void;
  changedOnly: boolean;
  onChangedOnly: (value: boolean) => void;
  showChanged: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="relative min-w-0 flex-1 basis-56">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Filter settings"
          placeholder="Filter by name, variable or description"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
          className="pl-8"
        />
      </div>
      {showChanged ? (
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={changedOnly}
            onChange={(event) => onChangedOnly(event.target.checked)}
            className="size-4 accent-primary"
          />
          Changed only
        </label>
      ) : null}
    </div>
  );
}

function EngineSettings({
  state,
  groups,
  current,
  filtering,
  editor,
}: {
  state: RowsState;
  groups: RowGroup[];
  current: string;
  filtering: boolean;
  editor: SettingsEditor;
}) {
  if (state.status === "idle") {
    return <Notice>No engines are configured in the dashboard's config file.</Notice>;
  }
  if (state.status === "loading") return <Notice>Loading settings…</Notice>;
  if (state.status === "error") return <RequestError error={state.error} />;
  const shown = current === ALL ? groups : groups.filter((group) => group.id === current);
  const visible = shown.filter((group) => group.rows.length > 0);
  return (
    <>
      {state.mode === "summary" ? (
        <Notice>
          This engine version does not report runtime properties (GET /properties), so this is its
          configuration summary, read-only. Secrets and file paths are never reported: only whether
          they are set, and counts.
          {MIN_EDIT_ENGINE_VERSION
            ? ` Engines from v${MIN_EDIT_ENGINE_VERSION} list every property and can change them here.`
            : null}
        </Notice>
      ) : state.snapshot ? (
        <>
          <SnapshotLine snapshot={state.snapshot} editor={editor} />
          {editor.writeUnsupported ? (
            <Notice>
              <span data-testid="write-unsupported">
                This engine version reports its properties but does not accept changes (PATCH
                /properties), so they are read-only here.
                {MIN_EDIT_ENGINE_VERSION
                  ? ` Engines from v${MIN_EDIT_ENGINE_VERSION} can change them.`
                  : null}
              </span>
            </Notice>
          ) : null}
          <AppliesUnknownNotice snapshot={state.snapshot} />
          <PendingNotice snapshot={state.snapshot} />
          <ApplyResultNotice editor={editor} />
          <SaveResultNotice editor={editor} />
        </>
      ) : null}
      {visible.length === 0 ? (
        <Notice>
          {filtering ? "No setting matches the filter." : "This engine reports no settings."}
        </Notice>
      ) : (
        visible.map((group) => <GroupCard key={group.id} group={group} />)
      )}
      {state.snapshot && editor.writable ? (
        <ReviewBar editor={editor} snapshot={state.snapshot} />
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Dashboard engines

function engineStatus(engine: Engine): { dot: "ok" | "bad"; text: string } {
  return engine.reachable
    ? { dot: "ok", text: engine.version ? `v${engine.version}` : "reachable" }
    : { dot: "bad", text: "unreachable" };
}

function DashboardEngines({ selected }: { selected: string | null }) {
  const engines = useEngines();
  const list = engines.data?.engines ?? [];
  return (
    <Card className="min-w-0 gap-0 py-0" data-testid="settings-dashboard">
      <section aria-labelledby="settings-dashboard" className="@container min-w-0 px-4 py-2.5">
        <header className="flex min-w-0 items-baseline gap-2 border-b pb-2">
          <h2 id="settings-dashboard" className="text-sm font-semibold">
            Engines
          </h2>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            from the dashboard's config file, read-only
          </span>
          <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
            {list.length}
          </span>
        </header>
        {engines.data?.configError ? (
          <div className="pt-2.5">
            <Notice tone="bad" role="alert">
              The config file is invalid, so the last good configuration is in use:{" "}
              {engines.data.configError}
            </Notice>
          </div>
        ) : null}
        {engines.isPending ? (
          <div className="py-2.5">
            <Notice>Loading engines…</Notice>
          </div>
        ) : engines.isError ? (
          <div className="py-2.5">
            <Notice tone="bad" role="alert">
              {engines.error.message}
            </Notice>
          </div>
        ) : list.length === 0 ? (
          <div className="py-2.5">
            <Notice>No engines are configured in the dashboard's config file.</Notice>
          </div>
        ) : (
          <ul className="flex min-w-0 flex-col">
            {list.map((engine) => {
              const status = engineStatus(engine);
              return (
                <li
                  key={engine.id}
                  data-engine={engine.id}
                  className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-b border-border/60 py-2 last:border-b-0 @2xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_auto]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <StatusDot
                      state={status.dot}
                      label={engine.reachable ? "Reachable" : "Unreachable"}
                    />
                    <span className="min-w-0 truncate text-sm font-medium">{engine.name}</span>
                    <code className="shrink-0 font-mono text-xs text-muted-foreground">
                      {engine.id}
                    </code>
                  </span>
                  <span
                    className={cn(
                      "w-24 text-right text-xs tabular-nums @2xl:order-last",
                      engine.reachable ? "text-muted-foreground" : "text-destructive",
                    )}
                  >
                    {status.text}
                  </span>
                  <span className="col-span-2 flex min-w-0 flex-wrap items-center gap-1.5 pl-4 text-xs text-muted-foreground @2xl:col-span-1 @2xl:pl-0">
                    {engine.publicUrl ? (
                      <code className="min-w-0 font-mono [overflow-wrap:anywhere]">
                        {engine.publicUrl}
                      </code>
                    ) : (
                      <span>no public URL</span>
                    )}
                    {engine.directVideo ? (
                      <StatusPill tone="neutral">direct video</StatusPill>
                    ) : null}
                    {engine.id === selected ? <StatusPill tone="info">selected</StatusPill> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------
// Page

export function SettingsView() {
  const search = useSearch({ strict: false }) as SettingsSearch;
  const navigate = useNavigate();
  const { engineId, label } = useEngineScope();
  const engines = useEngines();
  const state = useSettingRows(engineId);
  const editor = useSettingsEditor(
    engineId,
    state.status === "ready" && state.mode === "properties" ? state.snapshot : null,
  );
  const [query, setQuery] = useState("");
  const [changedOnly, setChangedOnly] = useState(false);

  const rows = state.status === "ready" ? state.rows : [];
  const properties = state.status === "ready" && state.mode === "properties";
  const filtering = query.trim().length > 0 || (properties && changedOnly);
  const allGroups = useMemo(() => groupRows(rows), [rows]);
  const filtered = useMemo(
    () =>
      filtering
        ? allGroups.map((group) => ({
            ...group,
            rows: group.rows.filter((row) => matchesFilter(row, query, properties && changedOnly)),
          }))
        : allGroups,
    [allGroups, filtering, query, properties, changedOnly],
  );

  // The URL decides the group; links and the select on phones both set it.
  const requested = search.group ?? ALL;
  const known =
    requested === ALL ||
    requested === DASHBOARD ||
    allGroups.some((group) => group.id === requested) ||
    state.status !== "ready";
  const current = known ? requested : ALL;

  const matchCount = (count: number) => (filtering ? count : null);
  const engineItems: NavItem[] =
    engineId === null
      ? []
      : [
          {
            id: ALL,
            label: "All",
            count: rows.length,
            matches: matchCount(filtered.reduce((sum, group) => sum + group.rows.length, 0)),
          },
          ...filtered.map((group, index) => ({
            id: group.id,
            label: groupLabel(group.id),
            count: allGroups[index]?.rows.length ?? 0,
            matches: matchCount(group.rows.length),
          })),
        ];
  const dashboardItem: NavItem = {
    id: DASHBOARD,
    label: "Engines",
    count: engines.data?.engines.length ?? 0,
    matches: null,
  };
  const engineLabel = engineId === null ? "Engine" : label;

  return (
    <div className="flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start">
      <GroupNav
        engineItems={engineItems}
        dashboardItem={dashboardItem}
        current={current}
        engineLabel={engineLabel}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <GroupSelect
          engineItems={engineItems}
          dashboardItem={dashboardItem}
          current={current}
          engineLabel={engineLabel}
          onSelect={(group) =>
            void navigate({
              to: "/settings",
              search: (prev: SettingsSearch) => ({
                engine: prev.engine,
                group: group === ALL ? undefined : group,
              }),
            })
          }
        />
        {current === DASHBOARD ? (
          <DashboardEngines selected={engineId} />
        ) : (
          <>
            {state.status === "ready" ? (
              <FilterBar
                query={query}
                onQuery={setQuery}
                changedOnly={changedOnly}
                onChangedOnly={setChangedOnly}
                showChanged={properties}
              />
            ) : null}
            <SettingsEditorContext.Provider value={editor}>
              <EngineSettings
                state={state}
                groups={filtered}
                current={current}
                filtering={filtering}
                editor={editor}
              />
            </SettingsEditorContext.Provider>
          </>
        )}
      </div>
    </div>
  );
}

/** The /settings route's page; loaded on demand by the router. */
export function SettingsPage() {
  return (
    <OpsPage path="/settings">
      <SettingsView />
    </OpsPage>
  );
}
