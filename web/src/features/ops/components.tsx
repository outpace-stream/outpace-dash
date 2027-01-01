import { Check, Copy, Info, TriangleAlert } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useEngines } from "@/lib/engines";
import { useEngineScope } from "@/lib/scope";
import { cn } from "@/lib/utils";

import type { EngineRequestError } from "./api";
import { formatAbsolute, formatRelative } from "./format";

/** On or off (or other words) for a boolean; `null` is "unknown". */
export function flagText(value: boolean | null, on = "on", off = "off"): string {
  return value === null ? "unknown" : value ? on : off;
}

export type Tone = "ok" | "warn" | "bad" | "neutral" | "info";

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

/** A message on the page: warnings and errors in a box, information as plain text. */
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
        "flex min-w-0 items-start gap-2 text-sm",
        tone === "info" && "text-muted-foreground",
        tone !== "info" && "rounded-lg border px-3 py-2",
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

/**
 * Renders `children` for the selected engine, or a notice while the engine list loads, fails or
 * is empty. Keyed by engine so switching engines starts fresh state.
 */
export function EngineGroups({ children }: { children: (engineId: string) => ReactNode }) {
  const engines = useEngines();
  const { engineId } = useEngineScope();

  if (engineId !== null) {
    return (
      <div key={engineId} className="flex min-w-0 flex-col gap-4">
        {children(engineId)}
      </div>
    );
  }
  if (engines.isPending) return <Notice>Loading engines…</Notice>;
  if (engines.isError) {
    return (
      <Notice tone="bad" role="alert">
        {engines.error.message}
      </Notice>
    );
  }
  return <Notice>No engines are configured in the dashboard's config file.</Notice>;
}
