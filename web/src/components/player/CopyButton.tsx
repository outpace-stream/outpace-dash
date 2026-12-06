import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/play/copy";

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
