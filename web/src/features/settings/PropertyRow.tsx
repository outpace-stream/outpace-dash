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
  type ValueDisplay,
} from "./model";

/**
 * One setting: name, value, source and how a change applies on a line (stacked on narrow cards), with the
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

/** Where the value comes from. Defaults stay quiet; anything set above them stands out. */
export function SourceBadge({
  source,
  saved = false,
}: {
  source: PropertySource;
  saved?: boolean;
}) {
  const label = sourceLabel(source, saved);
  return (
    <span
      title={label.title}
      data-source={source.layer}
      className={cn(
        "inline-flex min-w-12 shrink-0 justify-center rounded-full border px-1.5 py-px text-[11px] font-medium leading-4",
        source.layer === "default" && "border-transparent text-muted-foreground",
        source.layer !== "default" && "border-primary/30 bg-primary/10 text-primary",
        source.layer === "api" && !saved && "border-warning/30 bg-warning/10 text-warning",
      )}
    >
      <span className="sr-only">Source: </span>
      {label.text}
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
  now: "Applies now",
  restart: "Needs restart",
};

const APPLIES_TITLE: Record<Applies, string> = {
  now: "Applies now: a change takes effect when Apply returns",
  restart: "Needs restart: a change waits for the next engine start",
};

/**
 * What a change does on this engine (`meta.applies`): now or restart. Most properties need a
 * restart, so that tag stays quiet and the few that apply at once stand out. The planned class
 * is in the title and the expanded row.
 */
export function AppliesTag({ applies, planned }: { applies: Applies; planned: string | null }) {
  return (
    <span
      title={planned ? `${APPLIES_TITLE[applies]}. Planned: ${planned}.` : APPLIES_TITLE[applies]}
      data-applies={applies}
      className={cn(
        "inline-flex min-w-14 shrink-0 justify-center rounded border px-1 text-[10px] font-medium uppercase leading-4 tracking-wide",
        applies === "now"
          ? "border-success/40 text-success"
          : "border-border text-muted-foreground",
      )}
    >
      <span className="sr-only">{APPLIES_LABEL[applies]}</span>
      <span aria-hidden>{applies}</span>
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
  return (
    <div id={id} className="flex min-w-0 flex-col gap-2 pb-2.5 pl-6 text-xs">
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
      {row.layers.length > 0 ? (
        <div className="min-w-0">
          <p className="mb-1 text-muted-foreground">Layers, lowest to highest</p>
          <ol className="flex min-w-0 flex-col gap-0.5" aria-label={`Layers of ${row.id}`}>
            {row.layers.map((layer, index) => (
              <li
                key={layer.source.raw}
                data-effective={index === effective || undefined}
                className={cn(
                  "grid min-w-0 grid-cols-[3.5rem_minmax(0,1fr)] items-baseline gap-x-3 rounded px-1 py-0.5",
                  index === effective && "bg-muted",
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
                  {index === effective && index > 0 ? (
                    <span className="sr-only"> (in effect)</span>
                  ) : null}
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
  /** On narrow cards, give the value cell the whole width (an open editor), badges below. */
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
    <li data-property={row.id} className="min-w-0 border-b border-border/60 last:border-b-0">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-1.5 @2xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_auto]">
        {expandable ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            aria-label={row.id}
            onClick={() => setOpen((value) => !value)}
            className="col-span-2 flex min-w-0 items-start gap-1 rounded text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring @2xl:col-span-1"
          >
            {name}
          </button>
        ) : (
          <div className="col-span-2 flex min-w-0 items-start gap-1 @2xl:col-span-1">{name}</div>
        )}
        <div
          className={cn(
            "min-w-0 pl-[1.125rem] text-sm @2xl:pl-0",
            wideValue && "col-span-2 @2xl:col-span-1",
          )}
          data-slot="value"
        >
          {renderValue(row)}
        </div>
        {row.source || row.applies || row.pending ? (
          <div
            className={cn(
              "flex shrink-0 items-center justify-end gap-1.5",
              wideValue && "col-span-2 @2xl:col-span-1",
            )}
          >
            {row.pending ? (
              <span
                data-pending={row.pending.needs}
                className="rounded-full border border-warning/30 bg-warning/10 px-1.5 text-[11px] leading-4 text-warning"
                title={
                  row.pending.blockedBy.length > 0
                    ? `Pending: held until ${row.pending.blockedBy.join(", ")} apply, at the next engine restart`
                    : `Pending: kept, runs after an engine ${row.pending.needs}`
                }
              >
                pending
              </span>
            ) : null}
            {row.source ? <SourceBadge source={row.source} saved={row.saved} /> : null}
            {row.applies ? <AppliesTag applies={row.applies} planned={plannedText(row)} /> : null}
          </div>
        ) : (
          <span />
        )}
      </div>
      {open ? <RowDetail row={row} id={detailId} /> : null}
    </li>
  );
}
