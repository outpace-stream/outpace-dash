import { KeyRound, Pencil, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { type ReactNode, useId } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import {
  canEdit,
  type Draft,
  type EditorInput,
  editorKind,
  hasApiValue,
  initialInput,
  isNoop,
  isSecret,
} from "./edit";
import { displayValue, type Property, type SettingRow, sourceLabel } from "./model";
import { ValueText } from "./PropertyRow";
import { useEditorContext } from "./useSettingsEditor";

/**
 * The value cell of a writable row: the value with an Edit button, and while edited, a control
 * for the property's type (a switch, a number with its unit, a select, a list, JSON for maps,
 * text for the rest). Secrets are write-only: "Set new value" opens an empty password input,
 * and the current value is never shown or prefilled.
 */

const iconButton =
  "size-7 shrink-0 text-muted-foreground hover:text-foreground [&_svg:not([class*='size-'])]:size-3.5";

function IconAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={iconButton}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-2 rounded-md text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      <span
        aria-hidden
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors",
          checked ? "border-primary bg-primary" : "border-input bg-panel2",
        )}
      >
        <span
          className={cn(
            "inline-block size-3.5 rounded-full bg-foreground transition-transform",
            checked ? "translate-x-[1.1rem] bg-primary-foreground" : "translate-x-0.5",
          )}
        />
      </span>
      <span className={checked ? undefined : "text-muted-foreground"}>
        {checked ? "on" : "off"}
      </span>
    </button>
  );
}

function ListEditor({
  items,
  onChange,
  label,
  secret,
  invalid,
}: {
  items: string[];
  onChange: (items: string[]) => void;
  label: string;
  secret: boolean;
  invalid: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <ul className="flex min-w-0 flex-col gap-1" aria-label={label}>
        {items.map((item, index) => (
          // Items have no identity of their own; the index is the position being edited.
          // biome-ignore lint/suspicious/noArrayIndexKey: positional list editor
          <li key={index} className="flex min-w-0 items-center gap-1">
            <Input
              type={secret ? "password" : "text"}
              autoComplete={secret ? "new-password" : "off"}
              spellCheck={false}
              aria-label={`${label}, item ${index + 1}`}
              aria-invalid={invalid || undefined}
              value={item}
              onChange={(event) =>
                onChange(items.map((old, i) => (i === index ? event.target.value : old)))
              }
              className="h-8 font-mono text-xs md:text-xs"
            />
            <IconAction
              label={`Remove item ${index + 1}`}
              onClick={() =>
                onChange(items.length > 1 ? items.filter((_, i) => i !== index) : [""])
              }
            >
              <Trash2 />
            </IconAction>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 self-start px-2 text-xs text-muted-foreground"
        onClick={() => onChange([...items, ""])}
      >
        <Plus className="size-3.5" />
        Add item
      </Button>
    </div>
  );
}

/** The control for one property type. */
function Control({
  property,
  input,
  onChange,
  invalid,
}: {
  property: Property;
  input: EditorInput;
  onChange: (input: EditorInput) => void;
  invalid: boolean;
}) {
  const meta = property.meta;
  const secret = isSecret(property);
  const label = `New value for ${property.path}`;
  const kind = editorKind(meta);
  const text = typeof input === "string" ? input : "";
  switch (kind) {
    case "bool":
      return <Switch checked={input === true} onChange={onChange} label={label} />;
    case "uint":
      return (
        <span className="flex min-w-0 items-center gap-2">
          <Input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            aria-label={label}
            aria-invalid={invalid || undefined}
            value={text}
            onChange={(event) => onChange(event.target.value)}
            className="h-8 w-32 min-w-0 tabular-nums"
          />
          {meta?.unit ? (
            <span className="min-w-0 truncate text-xs text-muted-foreground">{meta.unit}</span>
          ) : null}
        </span>
      );
    case "enum":
      return (
        <select
          aria-label={label}
          aria-invalid={invalid || undefined}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          className="h-8 min-w-0 max-w-full rounded-md border border-input bg-panel2 px-2 font-mono text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
        >
          {text === "" ? <option value="">Choose…</option> : null}
          {meta?.values?.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      );
    case "list":
      return (
        <ListEditor
          items={Array.isArray(input) ? input : [text]}
          onChange={onChange}
          label={label}
          secret={secret}
          invalid={invalid}
        />
      );
    case "map":
      return (
        <textarea
          aria-label={label}
          aria-invalid={invalid || undefined}
          autoComplete="off"
          spellCheck={false}
          rows={4}
          value={text}
          placeholder={'{"name": "value"}'}
          onChange={(event) => onChange(event.target.value)}
          className="min-h-20 w-full min-w-0 rounded-md border border-input bg-transparent px-2 py-1 font-mono text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring aria-invalid:border-destructive"
        />
      );
    default:
      return (
        <Input
          type={secret ? "password" : "text"}
          autoComplete={secret ? "new-password" : "off"}
          spellCheck={false}
          aria-label={label}
          aria-invalid={invalid || undefined}
          placeholder={secret ? "New secret value" : undefined}
          value={text}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            "h-8 min-w-0",
            (secret || meta?.type === "addr" || meta?.type === "path") &&
              "font-mono text-xs md:text-xs",
          )}
        />
      );
  }
}

/** The value a reset falls back to: the highest layer below the API layer, else the default. */
function fallbackText(property: Property): { text: string; from: string } {
  const below = property.layers.filter((layer) => layer.source.layer !== "api");
  const top = below.at(-1);
  const context = {
    path: property.path,
    type: property.meta?.type,
    unit: property.meta?.unit,
    secret: property.meta?.secret,
  };
  if (top) return { text: displayValue(top, context).text, from: sourceLabel(top.source).title };
  return {
    text: displayValue({ value: property.meta?.default ?? null, set: false, keys: null }, context)
      .text,
    from: "Built-in default",
  };
}

function Errors({ id, messages }: { id: string; messages: string[] }) {
  if (messages.length === 0) return null;
  return (
    <ul id={id} className="flex min-w-0 flex-col gap-0.5" data-testid="property-error">
      {messages.map((message) => (
        <li
          key={message}
          role="alert"
          className="text-xs text-destructive [overflow-wrap:anywhere]"
        >
          {message}
        </li>
      ))}
    </ul>
  );
}

function ChangedMark() {
  return (
    <span
      className="rounded-full border border-primary/30 bg-primary/10 px-1.5 text-[11px] leading-4 text-primary"
      data-testid="draft-marker"
    >
      changed
    </span>
  );
}

function ResetDraft({
  property,
  secret,
  messages,
  onCancel,
}: {
  property: Property;
  secret: boolean;
  messages: string[];
  onCancel: () => void;
}) {
  const errorId = useId();
  const fallback = fallbackText(property);
  return (
    <div className="flex min-w-0 flex-col gap-1" data-draft="unset">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <ChangedMark />
        <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {secret ? "Clear the API value" : "Reset the API value"}; then{" "}
          <span className="text-foreground">{fallback.text}</span> ({fallback.from.toLowerCase()})
          applies
        </span>
        <IconAction label={`Keep ${property.path}`} onClick={onCancel}>
          <X />
        </IconAction>
      </div>
      <Errors id={errorId} messages={messages} />
    </div>
  );
}

function SetDraft({
  row,
  property,
  draft,
  messages,
  onChange,
  onReset,
  onCancel,
}: {
  row: SettingRow;
  property: Property;
  draft: Extract<Draft, { op: "set" }>;
  messages: string[];
  onChange: (input: EditorInput) => void;
  onReset: (() => void) | null;
  onCancel: () => void;
}) {
  const errorId = useId();
  const changed = !isNoop(property, draft);
  const secret = isSecret(property);
  return (
    <div className="flex min-w-0 flex-col gap-1" data-draft="set">
      <div className="flex min-w-0 items-start gap-1">
        <div className="min-w-0 flex-1" aria-describedby={messages.length ? errorId : undefined}>
          <Control
            property={property}
            input={draft.input}
            onChange={onChange}
            invalid={messages.length > 0}
          />
        </div>
        {onReset ? (
          <IconAction label={`Reset ${row.id} to the next layer`} onClick={onReset}>
            <RotateCcw />
          </IconAction>
        ) : null}
        <IconAction label={`Cancel editing ${row.id}`} onClick={onCancel}>
          <X />
        </IconAction>
      </div>
      {changed ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <ChangedMark />
          {secret ? (
            <span>New secret value, sent once and never shown again</span>
          ) : (
            <span className="min-w-0 [overflow-wrap:anywhere]">was {row.value.text}</span>
          )}
        </div>
      ) : null}
      <Errors id={errorId} messages={messages} />
    </div>
  );
}

/** A secret without a draft: whether it is set, "Set new value" and, for an API value, "Clear". */
function SecretActions({
  row,
  property,
  onSet,
  onClear,
}: {
  row: SettingRow;
  property: Property;
  onSet: () => void;
  onClear: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <ValueText value={row.value} />
      <span className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={onSet}
          aria-label={`Set new value for ${row.id}`}
        >
          <KeyRound className="size-3.5" />
          Set new value
        </Button>
        {hasApiValue(property) ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs text-muted-foreground"
            onClick={onClear}
            aria-label={`Clear the API value of ${row.id}`}
            title="Removes the value set through the API; a value from the config file, environment or command line applies again"
          >
            Clear
          </Button>
        ) : null}
      </span>
    </div>
  );
}

/** `renderValue` for Settings rows: read-only text, or the editor when the engine takes writes. */
export function EditableValue({ row }: { row: SettingRow }) {
  const editor = useEditorContext();
  const property = row.property;
  if (!editor?.writable || !property || !canEdit(row)) {
    return <ValueText value={row.value} />;
  }
  const draft = editor.drafts.get(row.id);
  const messages = editor.errors.get(row.id) ?? [];
  const secret = isSecret(property);
  const set = (next: Draft | null) => editor.setDraft(row.id, next);
  const start = () => set({ op: "set", input: initialInput(property) });
  const reset = hasApiValue(property) ? () => set({ op: "unset" }) : null;

  if (!draft) {
    if (secret) {
      return (
        <SecretActions
          row={row}
          property={property}
          onSet={start}
          onClear={() => set({ op: "unset" })}
        />
      );
    }
    return (
      <div className="flex min-w-0 items-center gap-1">
        <span className="min-w-0">
          <ValueText value={row.value} />
        </span>
        <IconAction label={`Edit ${row.id}`} onClick={start}>
          <Pencil />
        </IconAction>
        {messages.length > 0 ? <Errors id={`${row.id}-errors`} messages={messages} /> : null}
      </div>
    );
  }
  if (draft.op === "unset") {
    return (
      <ResetDraft
        property={property}
        secret={secret}
        messages={messages}
        onCancel={() => set(null)}
      />
    );
  }
  return (
    <SetDraft
      row={row}
      property={property}
      draft={draft}
      messages={messages}
      onChange={(input) => set({ op: "set", input })}
      onReset={secret ? null : reset}
      onCancel={() => set(null)}
    />
  );
}
