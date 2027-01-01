import { ChevronDown, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { Address, Addresses } from "@/lib/addresses";
import { probeReachable } from "@/lib/play/direct";
import { isMixedContent } from "@/lib/play/mixed";
import { cn } from "@/lib/utils";

const PROBE_TIMEOUT_MS = 3_000;
const AUTOMATIC = "automatic";

type Reach = "checking" | "yes" | "no";

/**
 * Whether this browser can tell if it reaches `address`. Loopback is the engine's machine, not
 * this one, and an https page may not contact http addresses.
 */
function canProbe(address: Address): boolean {
  return (
    address.kind !== "dashboard" &&
    address.kind !== "localhost" &&
    !isMixedContent(window.location.protocol, address.base)
  );
}

/** Asks every address once, when the menu opens. */
function useReach(options: Address[]): Record<string, Reach> {
  const [reach, setReach] = useState<Record<string, Reach>>({});
  const key = options
    .filter(canProbe)
    .map((option) => option.base)
    .join("\n");
  useEffect(() => {
    let live = true;
    const bases = key ? key.split("\n") : [];
    setReach(Object.fromEntries(bases.map((base) => [base, "checking"])));
    for (const base of bases) {
      void probeReachable(base, PROBE_TIMEOUT_MS).then((ok) => {
        if (live) setReach((current) => ({ ...current, [base]: ok ? "yes" : "no" }));
      });
    }
    return () => {
      live = false;
    };
  }, [key]);
  return reach;
}

const REACH_TEXT: Record<Reach, string> = {
  checking: "Checking…",
  yes: "Responds",
  no: "No answer",
};

function Option({ address, reach, label }: { address: Address; reach?: Reach; label?: string }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 break-words">{label ?? address.label}</span>
        {reach ? (
          <span
            className={cn(
              "shrink-0 text-xs text-muted-foreground",
              reach === "yes" && "text-success",
              reach === "no" && "text-warning",
            )}
          >
            {REACH_TEXT[reach]}
          </span>
        ) : null}
      </span>
      <span className="break-all font-mono text-xs text-muted-foreground">{address.base}</span>
      {address.note ? <span className="text-xs text-muted-foreground">{address.note}</span> : null}
    </span>
  );
}

function MenuBody({ addresses, onEdit }: { addresses: Addresses; onEdit: () => void }) {
  const reach = useReach(addresses.options);
  const { options, automatic, selected, isAutomatic, choose } = addresses;
  return (
    <>
      <DropdownMenuLabel>Address in links</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={isAutomatic ? AUTOMATIC : selected.base}
        onValueChange={(value) => choose(value === AUTOMATIC ? null : value)}
      >
        <DropdownMenuRadioItem value={AUTOMATIC}>
          <Option address={{ ...automatic, note: undefined }} label="Automatic" />
        </DropdownMenuRadioItem>
        {options.map((option) => (
          <DropdownMenuRadioItem key={option.base} value={option.base}>
            <Option address={option} reach={reach[option.base]} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem inset onSelect={onEdit}>
        Add or remove addresses…
      </DropdownMenuItem>
    </>
  );
}

function SavedDialog({
  addresses,
  open,
  onClose,
}: {
  addresses: Addresses;
  open: boolean;
  onClose: () => void;
}) {
  const nameId = useId();
  const urlId = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { saved, unavailable } = addresses;

  const close = () => {
    setError(null);
    onClose();
  };
  const run = async (change: Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await change;
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && close()}>
      <DialogContent>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            // React bubbles this through portals to a form around the button.
            event.stopPropagation();
            const form = new FormData(event.currentTarget);
            if (await run(addresses.save(String(form.get("name")), String(form.get("address"))))) {
              close();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Saved addresses</DialogTitle>
            <DialogDescription>
              Where players reach this engine: a VPN, NAT or reverse proxy address. Saved on the
              dashboard for everyone who uses it. Add an address again to rename it.
            </DialogDescription>
          </DialogHeader>
          {saved.length ? (
            <ul
              aria-label="Saved addresses"
              className="-m-1 grid max-h-[40vh] min-w-0 gap-2 overflow-y-auto p-1"
            >
              {saved.map(({ name, url }) => (
                <li key={url} className="flex min-w-0 items-center justify-between gap-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="break-words text-sm">{name}</span>
                    <span className="break-all font-mono text-xs text-muted-foreground">{url}</span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${name}: ${url}`}
                    disabled={busy}
                    onClick={() => void run(addresses.remove(url))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {unavailable ? (
            <p className="text-sm text-warning">
              {unavailable}. Turn on persistence, or list addresses in the config file.
            </p>
          ) : (
            <>
              <label htmlFor={nameId} className="grid min-w-0 gap-1 text-sm">
                Name
                <Input
                  id={nameId}
                  name="name"
                  autoComplete="off"
                  maxLength={100}
                  placeholder="Tailscale"
                />
              </label>
              <label htmlFor={urlId} className="grid min-w-0 gap-1 text-sm">
                Address
                <Input
                  id={urlId}
                  name="address"
                  autoComplete="off"
                  spellCheck={false}
                  inputMode="url"
                  placeholder="http://100.64.0.10:6878"
                />
              </label>
            </>
          )}
          {error ? (
            <p role="alert" className="break-words text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              {unavailable ? "Close" : "Cancel"}
            </Button>
            {unavailable ? null : <Button disabled={busy}>Save and use</Button>}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The arrow of a split button: picks the address its links use. `children` are the buttons it is
 * joined to; the choice applies to every link of the engine.
 */
export function AddressMenu({
  addresses,
  size = "default",
  variant = "outline",
  label,
  disabled = false,
  children,
}: {
  addresses: Addresses;
  size?: "sm" | "default";
  /** Same as the buttons it is joined to. */
  variant?: "outline" | "ghost";
  /** Names what the button belongs to, in lists with several. */
  label?: string;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const name = `Choose address${label ? `: ${label}` : ""}`;
  return (
    <span className="inline-flex min-w-0 [&>[data-slot=button]:not(:first-child)]:rounded-l-none [&>[data-slot=button]:not(:first-child)]:border-l-0 [&>[data-slot=button]:not(:last-child)]:rounded-r-none">
      {children}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            data-slot="button"
            type="button"
            size={size}
            variant={variant}
            className="px-2"
            disabled={disabled}
            aria-label={name}
            title={`Address: ${addresses.selected.base}`}
          >
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-1rem)]">
          <MenuBody addresses={addresses} onEdit={() => setEditing(true)} />
        </DropdownMenuContent>
      </DropdownMenu>
      <SavedDialog addresses={addresses} open={editing} onClose={() => setEditing(false)} />
    </span>
  );
}
