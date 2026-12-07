import { Check, Copy, Info, TriangleAlert } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { StatusDot } from "@/components/shell/StatusDot";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { type Engine, useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";
import { cn } from "@/lib/utils";

import type { EngineRequestError } from "./api";
import { formatAbsolute, formatRelative } from "./format";

export type Tone = "ok" | "warn" | "bad" | "neutral" | "info";

const TONE_CLASS: Record<Tone, string> = {
  ok: "border-success/30 bg-success/10 text-success",
  warn: "border-warning/30 bg-warning/10 text-warning",
  bad: "border-destructive/30 bg-destructive/10 text-destructive",
  neutral: "border-border bg-muted text-muted-foreground",
  info: "border-primary/30 bg-primary/10 text-primary",
};

/** Small rounded status label. */
export function StatusPill({
  tone,
  children,
  title,
}: {
  tone: Tone;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      data-tone={tone}
      title={title}
      className={cn(
        "inline-flex max-w-full shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4",
        TONE_CLASS[tone],
      )}
    >
      <span className="truncate">{children}</span>
    </span>
  );
}

/** An on/off pill for booleans; `null` is "unknown". */
export function FlagPill({
  value,
  on = "on",
  off = "off",
}: {
  value: boolean | null;
  on?: string;
  off?: string;
}) {
  if (value === null) return <StatusPill tone="neutral">unknown</StatusPill>;
  return <StatusPill tone={value ? "ok" : "neutral"}>{value ? on : off}</StatusPill>;
}

/** "3 min ago", with the absolute time on hover. */
export function RelativeTime({ unix }: { unix: number | null }) {
  return (
    <time
      dateTime={unix === null ? undefined : new Date(unix * 1000).toISOString()}
      title={formatAbsolute(unix)}
    >
      {formatRelative(unix)}
    </time>
  );
}

/**
 * Copies text to the clipboard. The Clipboard API needs a secure context, and dashboards often run
 * on plain http inside a LAN, so this falls back to a hidden textarea and `execCommand`.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="size-7 shrink-0"
      aria-label={state === "copied" ? `Copied ${label}` : `Copy ${label}`}
      title={state === "failed" ? "Copy failed: select the text instead" : `Copy ${label}`}
      onClick={async () => {
        const ok = await copyText(value);
        setState(ok ? "copied" : "failed");
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setState("idle"), 1500);
      }}
    >
      {state === "copied" ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </Button>
  );
}

/** A monospace address with a copy button; long values wrap instead of overflowing. */
export function Address({ value, label }: { value: string | null; label: string }) {
  if (!value) return <span className="text-muted-foreground">not set</span>;
  return (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1">
      <code className="min-w-0 break-all font-mono text-xs">{value}</code>
      <CopyButton value={value} label={label} />
    </span>
  );
}

/** Label/value rows: one column in narrow cards, two once the card is 32rem wide. */
export function Fields({ children }: { children: ReactNode }) {
  return <dl className="grid min-w-0 grid-cols-1 gap-x-4 gap-y-1.5 @lg:grid-cols-2">{children}</dl>;
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 border-b border-border/60 pb-1">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center justify-end gap-1 text-right text-sm tabular-nums">
        {children}
      </dd>
    </div>
  );
}

/** Informational or warning notice inside a card. */
export function Notice({
  tone = "info",
  children,
  role,
}: {
  tone?: "info" | "warn" | "bad";
  children: ReactNode;
  role?: "status" | "alert";
}) {
  const Icon = tone === "info" ? Info : TriangleAlert;
  return (
    <div
      role={role}
      data-notice={tone}
      className={cn(
        "flex min-w-0 items-start gap-2 rounded-lg border px-3 py-2 text-sm",
        tone === "info" && "border-border bg-muted text-muted-foreground",
        tone === "warn" && "border-warning/30 bg-warning/10 text-foreground",
        tone === "bad" && "border-destructive/30 bg-destructive/10 text-foreground",
      )}
    >
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "warn" && "text-warning",
          tone === "bad" && "text-destructive",
        )}
      />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}

/** How a failed request is shown: unsupported routes are a quiet notice, the rest an alert. */
export function RequestError({ error }: { error: Error | null }) {
  const request = error as EngineRequestError | null;
  if (request?.kind === "unsupported") {
    return <Notice>Not reported by this engine version.</Notice>;
  }
  return (
    <Notice tone="bad" role="alert">
      {error?.message ?? "Request failed."}
      {request?.kind === "unreachable" || request?.kind === "failed" ? (
        <span className="text-muted-foreground"> Retrying every 15 s.</span>
      ) : null}
    </Notice>
  );
}

export function SectionCard({
  title,
  action,
  children,
  testId,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <Card className="min-w-0" data-testid={testId}>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 pb-2.5">
        <CardTitle className="min-w-0 text-sm">{title}</CardTitle>
        {action}
      </CardHeader>
      <CardContent className="@container flex min-w-0 flex-col gap-3">{children}</CardContent>
    </Card>
  );
}

/**
 * Focus handling for a two-step confirm. The confirm button takes focus when armed (via
 * `autoFocus`); disarming through Cancel or a timeout calls `disarmed` first, which returns focus
 * to the trigger when focus was still inside the confirm group, and can announce why.
 */
export function useConfirmFocus(armed: boolean) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLSpanElement>(null);
  const restore = useRef(false);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    if (armed) setAnnouncement("");
    else if (restore.current) triggerRef.current?.focus();
    restore.current = false;
  }, [armed]);
  // Stable, so a timer effect that depends on it is not restarted by every render.
  const disarmed = useCallback((message = "") => {
    const active = typeof document === "undefined" ? null : document.activeElement;
    restore.current = groupRef.current?.contains(active) ?? false;
    setAnnouncement(message);
  }, []);
  return { triggerRef, groupRef, announcement, disarmed };
}

/** Polite live region for a confirm step's announcements; renders nothing visible. */
export function LiveAnnouncement({ text }: { text: string }) {
  return (
    <span className="sr-only" aria-live="polite">
      {text}
    </span>
  );
}

/** How long an armed confirm waits before it cancels itself. */
const CONFIRM_TIMEOUT_MS = 5000;

/**
 * Two-step confirm for destructive actions: the first press arms the button, the second within
 * a few seconds runs the action. Keeps the decision next to the row it affects.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled,
  pending,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  pending?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const focus = useConfirmFocus(armed);
  const { disarmed } = focus;
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => {
      disarmed(`${confirmLabel} cancelled: not confirmed in time.`);
      setArmed(false);
    }, CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [armed, confirmLabel, disarmed]);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {armed ? (
        <span ref={focus.groupRef} className="inline-flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="destructive"
            autoFocus
            onClick={() => {
              disarmed();
              setArmed(false);
              onConfirm();
            }}
          >
            {confirmLabel}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              disarmed();
              setArmed(false);
            }}
          >
            Cancel
          </Button>
        </span>
      ) : (
        <Button
          ref={focus.triggerRef}
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled || pending}
          onClick={() => setArmed(true)}
        >
          {pending ? `${label}…` : label}
        </Button>
      )}
      <LiveAnnouncement text={focus.announcement} />
    </span>
  );
}

function EngineHeading({ engine, id }: { engine: Engine | null; id: string }) {
  const state = engine ? (engine.reachable ? "ok" : "bad") : "unknown";
  return (
    <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
      <StatusDot
        state={state}
        label={engine ? (engine.reachable ? "Reachable" : "Unreachable") : "Status unknown"}
      />
      <span className="truncate">{engine?.name ?? id}</span>
      {engine?.version ? (
        <span className="shrink-0 text-xs font-normal text-muted-foreground">
          v{engine.version}
        </span>
      ) : null}
    </h2>
  );
}

/**
 * Renders `children` once per engine in scope. In All engines scope each engine gets its own
 * labelled group; in single-engine scope the page shows just that engine (the scope chip names
 * it). Each group mounts its own queries, so one failing engine never blanks the others.
 */
export function EngineGroups({ children }: { children: (engineId: string) => ReactNode }) {
  const engines = useEngines();
  const { engineId, engine } = useEngineScope();

  if (engineId !== null) {
    if (engines.data && !engine) {
      return (
        <Notice tone="warn" role="alert">
          No engine with id <code className="font-mono">{engineId}</code> is configured.
        </Notice>
      );
    }
    return <div className="flex min-w-0 flex-col gap-4">{children(engineId)}</div>;
  }

  if (engines.isPending) return <Notice>Loading engines…</Notice>;
  if (engines.isError) {
    return (
      <Notice tone="bad" role="alert">
        {engines.error.message}
      </Notice>
    );
  }
  if (engines.data.engines.length === 0) {
    return <Notice>No engines are configured in the dashboard's config file.</Notice>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {engines.data.engines.map((item) => (
        <section
          key={item.id}
          data-engine-group={item.id}
          aria-label={item.name}
          className="flex min-w-0 flex-col gap-3"
        >
          <EngineHeading engine={item} id={item.id} />
          {children(item.id)}
        </section>
      ))}
    </div>
  );
}
