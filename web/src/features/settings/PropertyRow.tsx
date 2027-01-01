import { ChevronRight, Lock } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { cn } from "@/lib/utils";

import {
  type Applies,
  displayValue,
  type PendingChange,
  type PropertySource,
  type SettingRow,
  sourceLabel,
  sourcePhrase,
  type ValueDisplay,
} from "./model";

/**
 * One setting: its name over a line that says where the value comes from and how a change applies,
 * with the value beside them (below them while an editor is open on a narrow page), and the
 * description, default, variable and per-layer values in a disclosure below. The value cell is
 * its own slot (`renderValue`) so an editor can replace it with an input and a pending marker
 * without touching the rest of the row.
 */

/** The dotted path below the group, with its last segment emphasized. */
export function PathName({ name }: { name: string }) {
  const dot = name.lastIndexOf(".");
  return (
    <span className="min-w-0 font-mono text-[13px] [overflow-wrap:anywhere]">
      {dot >= 0 ? <span className="text-muted-foreground">{name.slice(0, dot + 1)}</span> : null}
      <span className="font-medium text-foreground">{name.slice(dot + 1)}</span>
    </span>
  );
}

/** A value formatted by type: on/off, set/not set, numbers with units, literal strings. */
export function ValueText({ value }: { value: ValueDisplay }) {
  switch (value.kind) {
    case "on":
    case "off":
      return (
        <span className="inline-flex items-center gap-1.5" data-value={value.kind}>
          <span
            aria-hidden
            className={cn(
              "size-1.5 rounded-full",
              value.kind === "on" ? "bg-success" : "border border-muted-foreground",
            )}
          />
          <span className={value.kind === "off" ? "text-muted-foreground" : undefined}>
            {value.text}
          </span>
        </span>
      );
    case "secret-set":
    case "secret-unset":
      return (
        <span
          className={cn(
            "inline-flex min-w-0 items-center gap-1.5",
            value.kind === "secret-unset" && "text-muted-foreground",
          )}
          data-value={value.kind}
        >
          <Lock aria-hidden className="size-3 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{value.text}</span>
        </span>
      );
    case "unset":
    case "empty":
      return <span className="text-muted-foreground">{value.text}</span>;
    case "number":
      return (
        <span className="tabular-nums" title={value.title}>
          {value.text}
          {value.unit ? <span className="text-muted-foreground"> {value.unit}</span> : null}
        </span>
      );
    default:
      return (
        <span
          className={cn("min-w-0 [overflow-wrap:anywhere]", value.mono && "font-mono text-xs")}
          title={value.title}
        >
          {value.text}
        </span>
      );
  }
}

/** Where the value comes from, in words. Defaults stay quiet; anything set above them stands out. */
export function SourceText({ source, saved = false }: { source: PropertySource; saved?: boolean }) {
  const unsaved = source.layer === "api" && !saved;
  return (
    <span
      title={sourceLabel(source, saved).title}
      data-source={source.layer}
      className={cn(source.layer !== "default" && "text-foreground", unsaved && "text-warning")}
    >
      {sourcePhrase(source)}
      {unsaved ? ", not saved" : null}
    </span>
  );
}

/** The planned class in words, for example "live, new HLS packagers": secondary detail. */
export function plannedText(row: Pick<SettingRow, "apply" | "applyNote">): string | null {
  if (!row.apply) return null;
  if (row.apply === "live") return row.applyNote ? `live, ${row.applyNote}` : "live";
  if (row.apply === "reload") return row.applyNote ? `reload (${row.applyNote})` : "reload";
  return "restart";
}

const APPLIES_LABEL: Record<Applies, string> = {
  now: "applies now",
  restart: "applies on restart",
};

const APPLIES_TITLE: Record<Applies, string> = {
  now: "Applies now: a change takes effect when Apply returns",
  restart: "Needs restart: a change waits for the next engine start",
};

/**
 * What a change does on this engine (`meta.applies`): now or on restart. The planned class is in
 * the title and the expanded row.
 */
export function AppliesText({ applies, planned }: { applies: Applies; planned: string | null }) {
  return (
    <span
      title={planned ? `${APPLIES_TITLE[applies]}. Planned: ${planned}.` : APPLIES_TITLE[applies]}
      data-applies={applies}
    >
      {APPLIES_LABEL[applies]}
    </span>
  );
}

function DetailItem({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function appliesText(row: SettingRow): string {
  if (row.applies === "now") return "now, when Apply returns";
  if (row.applies === "restart") return "at the next engine start";
  return "not reported by this engine version";
}

function pendingText(pending: PendingChange): string {
  return pending.blockedBy.length > 0
    ? "kept, held until the changes it waits for apply, at the next engine restart"
    : `kept, runs after an engine ${pending.needs}`;
}

function RowDetail({ row, id }: { row: SettingRow; id: string }) {
  const planned = plannedText(row);
  const effective = row.effectiveLayer;
  // One layer only repeats the value and source the row already shows.
  const layered = row.layers.length > 1;
  return (
    <div id={id} className="flex min-w-0 flex-col gap-2 pt-2 pb-1 pl-[1.125rem] text-xs">
      {row.doc ? <p className="text-sm text-muted-foreground">{row.doc}</p> : null}
      <dl className="flex min-w-0 flex-col gap-1">
        <DetailItem label="Property">
          <code className="font-mono">{row.id}</code>
        </DetailItem>
        {row.env ? (
          <DetailItem label="Variable">
            <code className="font-mono">{row.env}</code>
            {row.aliases.length > 0 ? (
              <span className="text-muted-foreground"> (also {row.aliases.join(", ")})</span>
            ) : null}
          </DetailItem>
        ) : null}
        {row.defaultText !== null ? (
          <DetailItem label="Default">{row.defaultText}</DetailItem>
        ) : null}
        {row.typeText ? <DetailItem label="Type">{row.typeText}</DetailItem> : null}
        {row.property ? <DetailItem label="Applies">{appliesText(row)}</DetailItem> : null}
        {planned ? <DetailItem label="Planned">{planned}</DetailItem> : null}
        {row.flags.length > 0 ? (
          <DetailItem label="Flags">{row.flags.join(", ")}</DetailItem>
        ) : null}
        {row.pending ? (
          <DetailItem label="Pending">
            {pendingText(row.pending)}
            {row.pending.unit ? ` (${row.pending.unit} unit)` : ""}
          </DetailItem>
        ) : null}
        {row.pending ? (
          <DetailItem label="Running">
            <ValueText value={pendingEffective(row)} />
          </DetailItem>
        ) : null}
        {row.pending && row.pending.blockedBy.length > 0 ? (
          <DetailItem label="Waits for">
            {row.pending.blockedBy.map((path, index) => (
              <span key={path}>
                {index > 0 ? ", " : null}
                <code className="font-mono">{path}</code>
              </span>
            ))}
          </DetailItem>
        ) : null}
      </dl>
      {layered ? (
        <div className="min-w-0">
          <p className="mb-1 text-muted-foreground">
            Set in more than one place; the last one wins
          </p>
          <ol className="flex min-w-0 flex-col gap-1" aria-label={`Layers of ${row.id}`}>
            {row.layers.map((layer, index) => (
              <li
                key={layer.source.raw}
                data-effective={index === effective || undefined}
                className={cn(
                  "grid min-w-0 grid-cols-[6rem_minmax(0,1fr)] gap-x-3",
                  index !== effective && "text-muted-foreground",
                )}
              >
                <span className="text-muted-foreground" title={sourceLabel(layer.source).title}>
                  {sourceLabel(layer.source).text}
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <ValueText value={layer.value} />
                  {layer.line !== null ? (
                    <span className="text-muted-foreground"> (line {layer.line})</span>
                  ) : null}
                  {layer.source.env ? (
                    <span className="text-muted-foreground"> from {layer.source.env}</span>
                  ) : null}
                  {index === effective ? <span className="font-medium">, in use</span> : null}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

/** The value the engine runs while a change is pending. */
function pendingEffective(row: SettingRow): ValueDisplay {
  const pending = row.pending;
  const meta = row.property?.meta;
  return displayValue(
    { value: pending?.effective ?? null, set: pending?.effectiveSet ?? null, keys: null },
    { path: row.id, type: meta?.type, unit: meta?.unit, secret: meta?.secret },
  );
}

/** Whether a row has anything to show when expanded. */
function hasDetail(row: SettingRow): boolean {
  return (
    row.doc !== null ||
    row.env !== null ||
    row.layers.length > 0 ||
    row.defaultText !== null ||
    row.pending !== null
  );
}

export function PropertyRow({
  row,
  renderValue = (item) => <ValueText value={item.value} />,
  wideValue = false,
}: {
  row: SettingRow;
  /** The value cell; an editor replaces this. */
  renderValue?: (row: SettingRow) => ReactNode;
  /** On a narrow page, give the value cell its own line (an open editor). */
  wideValue?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const expandable = hasDetail(row);
  const name = (
    <>
      <ChevronRight
        aria-hidden
        className={cn(
          "mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform",
          open && "rotate-90",
          !expandable && "invisible",
        )}
      />
      <PathName name={row.name} />
    </>
  );
  return (
    <li data-property={row.id} className="min-w-0 py-2">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,45%)] items-center gap-x-4 gap-y-1.5 @2xl:grid-cols-2">
        <div className={cn("min-w-0", wideValue && "col-span-2 @2xl:col-span-1")}>
          {expandable ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={open ? detailId : undefined}
              aria-label={row.id}
              onClick={() => setOpen((value) => !value)}
              className="flex w-full min-w-0 items-start gap-1 rounded text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
            >
              {name}
            </button>
          ) : (
            <div className="flex min-w-0 items-start gap-1">{name}</div>
          )}
          {row.source || row.applies || row.pending ? (
            <p className="pl-[1.125rem] text-xs text-muted-foreground">
              {row.source ? <SourceText source={row.source} saved={row.saved} /> : null}
              {row.source && row.applies ? ", " : null}
              {row.applies ? (
                <AppliesText applies={row.applies} planned={plannedText(row)} />
              ) : null}
              {row.pending ? (
                <>
                  {row.source || row.applies ? ", " : null}
                  <span
                    data-pending={row.pending.needs}
                    className="font-medium text-warning"
                    title={
                      row.pending.blockedBy.length > 0
                        ? `Pending: held until ${row.pending.blockedBy.join(", ")} apply, at the next engine restart`
                        : `Pending: kept, runs after an engine ${row.pending.needs}`
                    }
                  >
                    pending
                  </span>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
        <div
          className={cn(
            "min-w-0 text-sm",
            wideValue && "col-span-2 pl-[1.125rem] @2xl:col-span-1 @2xl:pl-0",
          )}
          data-slot="value"
        >
          {renderValue(row)}
        </div>
      </div>
      {open ? <RowDetail row={row} id={detailId} /> : null}
    </li>
  );
}
