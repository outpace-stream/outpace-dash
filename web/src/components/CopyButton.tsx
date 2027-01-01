import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/copy";
import { cn } from "@/lib/utils";

/**
 * Copies `text`. When the browser refuses (no clipboard access), the URL is shown in a prompt so
 * it can still be copied by hand.
 */
export function CopyButton({
  text,
  label = "Copy URL",
  disabledReason,
  size = "sm",
  variant = "outline",
}: {
  text: string | null;
  label?: string;
  /** Shown as the tooltip when there is nothing to copy. */
  disabledReason?: string;
  size?: "sm" | "default";
  variant?: "outline" | "secondary" | "default";
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      disabled={text === null}
      title={text === null ? disabledReason : text}
      onClick={async () => {
        if (text === null) return;
        if (await copyText(text)) setCopied(true);
        else window.prompt("Copy this URL", text);
      }}
    >
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </Button>
  );
}

/** An icon that copies `text`, for a value shown next to it. */
export function CopyIconButton({
  text,
  label,
  className,
}: {
  text: string;
  /** Accessible name, for example "Copy content id". */
  label: string;
  className?: string;
}) {
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn("size-7 shrink-0", className)}
      aria-label={copied ? "Copied" : copied === false ? "Copy failed" : label}
      title={copied ? "Copied" : copied === false ? "Copy failed, select the text instead" : label}
      onClick={async () => setCopied(await copyText(text))}
    >
      {copied ? (
        <Check aria-hidden className="size-3.5" />
      ) : (
        <Copy aria-hidden className="size-3.5" />
      )}
    </Button>
  );
}
