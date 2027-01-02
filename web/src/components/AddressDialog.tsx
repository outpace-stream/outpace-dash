import { Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { type Address, type Addresses, useAddresses } from "@/lib/addresses";
import type { Engine } from "@/lib/engines";
import { probeReachable } from "@/lib/play/direct";
import { isMixedContent } from "@/lib/play/mixed";
import { cn } from "@/lib/utils";

const PROBE_TIMEOUT_MS = 3_000;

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

/** Asks every address once, when the dialog opens. */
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

function Choice({
  group,
  checked,
  onChoose,
  address,
  reach,
  label,
}: {
  group: string;
  checked: boolean;
  onChoose: () => void;
  address: Address;
  reach?: Reach;
  label?: string;
}) {
  return (
    <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md px-2 py-2 text-sm hover:bg-accent has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring">
      <input
        type="radio"
        name={group}
        checked={checked}
        onChange={onChoose}
        className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
      />
      <Option address={address} reach={reach} label={label} />
    </label>
  );
}

function Choices({ addresses }: { addresses: Addresses }) {
  const group = useId();
  const reach = useReach(addresses.options);
  const { options, automatic, selected, isAutomatic, choose } = addresses;
  return (
    <fieldset className="-mx-2 flex min-w-0 flex-col gap-0.5">
      <legend className="sr-only">Address in links</legend>
      <Choice
        group={group}
        checked={isAutomatic}
        onChoose={() => choose(null)}
        address={{ ...automatic, note: undefined }}
        label="Automatic"
      />
      {options.map((option) => (
        <Choice
          key={option.base}
          group={group}
          checked={!isAutomatic && selected.base === option.base}
          onChoose={() => choose(option.base)}
          address={option}
          reach={reach[option.base]}
        />
      ))}
    </fieldset>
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

function AddressDialogBody({ engine }: { engine: Engine }) {
  const addresses = useAddresses(engine);
  const [editing, setEditing] = useState(false);
  if (!addresses) return null;
  return (
    <>
      <Choices addresses={addresses} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => setEditing(true)}>
          Add or remove addresses…
        </Button>
        <DialogClose asChild>
          <Button type="button">Done</Button>
        </DialogClose>
      </DialogFooter>
      <SavedDialog addresses={addresses} open={editing} onClose={() => setEditing(false)} />
    </>
  );
}

/**
 * The one place to pick the address an engine's links use. A choice applies at once, to every
 * link of the engine. Opened from the engine switcher, and by `ChangeAddressButton` where the
 * chosen address does not work.
 */
export function AddressDialog({
  engine,
  open,
  onClose,
}: {
  engine: Engine;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Address in links</DialogTitle>
          <DialogDescription>
            Where players reach {engine.name}. Used by Open in VLC, Copy URL and the M3U, and
            remembered in this browser.
          </DialogDescription>
        </DialogHeader>
        <AddressDialogBody engine={engine} />
      </DialogContent>
    </Dialog>
  );
}

/** Opens the engine's address setting from a place where the chosen address matters. */
export function ChangeAddressButton({ engine }: { engine: Engine }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        Change address
      </Button>
      <AddressDialog engine={engine} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
