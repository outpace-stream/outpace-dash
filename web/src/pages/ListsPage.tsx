import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Download, MoreHorizontal, Play, Plus, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AddressMenu } from "@/components/AddressMenu";
import { Page, rowClass, Section, SectionText } from "@/components/layout/Page";
import { SideList } from "@/components/layout/SideList";
import { CopyButton } from "@/components/player/CopyButton";
import { usePlayer } from "@/components/player/PlayerProvider";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useAddresses } from "@/lib/addresses";
import type { Engine } from "@/lib/engines";
import { proxyUrl, publicUrl } from "@/lib/play/api";
import { parseSelector } from "@/lib/play/selector";
import { useEngineScope } from "@/lib/scope";
import { cn } from "@/lib/utils";

type List = {
  id: string;
  name: string;
  remote: boolean;
  failed: boolean;
  channels: number;
  unsupported: number;
};
type Channel = { network: string; id: string; name: string; group: string };

async function request(engine: string, path: string, init: RequestInit = {}) {
  const response = await fetch(proxyUrl(engine, path), {
    ...init,
    signal: init.signal ?? AbortSignal.timeout(30000),
  });
  if (!response.ok) {
    if (response.status === 404 && path.startsWith("lists/"))
      throw new Error("This list is no longer on the engine.");
    if (response.status === 404)
      throw new Error(
        "Lists unavailable. Enable lists.enabled on a compatible engine and restart it.",
      );
    if (response.status === 409) throw new Error("Another list is updating. Try again shortly.");
    if (response.status === 413) throw new Error("The dashboard accepts up to 1 MiB per import.");
    throw new Error(
      `List request failed (HTTP ${response.status}). Check the source and try again.`,
    );
  }
  return response;
}

interface ListDialogProps {
  open: boolean;
  onClose: () => void;
  name: string;
  busy: boolean;
  error: string;
  /** The buttons that open these dialogs are not Radix triggers, so the page returns focus. */
  onCloseAutoFocus: (event: Event) => void;
}

function DialogError({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

/** Stays open until the engine answers, so a failure keeps what was typed. */
function RenameDialog({
  open,
  onClose,
  name,
  busy,
  error,
  onCloseAutoFocus,
  onRename,
}: ListDialogProps & { onRename: (name: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const next = String(new FormData(e.currentTarget).get("name")).trim();
            if (!next || busy) return;
            if (next === name) onClose();
            else onRename(next);
          }}
        >
          <DialogHeader>
            <DialogTitle>Rename list</DialogTitle>
            <DialogDescription>The channels and the source stay the same.</DialogDescription>
          </DialogHeader>
          <Input
            name="name"
            required
            maxLength={128}
            autoComplete="off"
            defaultValue={name}
            aria-label="List name"
          />
          <DialogError error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy}>{busy ? "Renaming…" : "Rename"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Stays open until the engine answers, so a failure keeps what was entered. */
function AddDialog({
  open,
  onClose,
  busy,
  error,
  onCloseAutoFocus,
  onAdd,
}: Omit<ListDialogProps, "name"> & { onAdd: (form: FormData) => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) onAdd(new FormData(e.currentTarget));
          }}
        >
          <DialogHeader>
            <DialogTitle>Add list</DialogTitle>
            <DialogDescription>Subscribe to a URL, or upload a file once.</DialogDescription>
          </DialogHeader>
          <Input
            name="name"
            required
            maxLength={128}
            autoComplete="off"
            placeholder="List name"
            aria-label="List name"
          />
          <Input
            name="url"
            type="url"
            autoComplete="off"
            placeholder="Public HTTP(S) subscription URL"
            aria-label="Subscription URL"
          />
          <label htmlFor="list-file" className="grid min-w-0 gap-2 text-sm">
            Or upload M3U, W3U, CSV or text
            <Input id="list-file" name="file" type="file" />
          </label>
          <DialogError error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy}>{busy ? "Importing…" : "Import"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({
  open,
  onClose,
  name,
  busy,
  error,
  onCloseAutoFocus,
  onRemove,
}: ListDialogProps & { onRemove: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && !busy && onClose()}>
      <AlertDialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the list and its saved channels from the engine.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <DialogError error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            disabled={busy}
            onClick={(event) => {
              // Stay open until the engine answers, so a failure shows here.
              event.preventDefault();
              onRemove();
            }}
          >
            {busy ? "Removing…" : "Remove list"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Channels shown at a time: full rows in one, two and three columns. */
const PAGE = 48;

function Library({ engine }: { engine: Engine }) {
  const client = useQueryClient();
  const player = usePlayer();
  const navigate = useNavigate();
  const [id, select] = useState("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // null shows every group; the empty string is the engine's name for ungrouped channels.
  const [group, setGroup] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [dialog, setDialog] = useState<"rename" | "remove" | null>(null);
  const key = ["library", engine.id];
  const lists = useQuery<List[]>({
    queryKey: [...key, "lists"],
    queryFn: async ({ signal }) => (await request(engine.id, "lists", { signal })).json(),
    retry: false,
  });
  const current = lists.data?.find((l) => l.id === id);
  const prefix = current ? `lists/${encodeURIComponent(current.id)}/` : "";
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (group !== null) params.set("group", group);
  const suffix = params.size ? `?${params}` : "";
  const result = useQuery<Channel[]>({
    queryKey: [...key, prefix, suffix],
    enabled: !!lists.data?.length,
    queryFn: async ({ signal }) =>
      (await request(engine.id, `${prefix}channels${suffix}`, { signal })).json(),
    retry: false,
    gcTime: 0,
    // Keep the rows on screen while a new filter loads, but never another list's rows.
    placeholderData: (previous, query) => (query?.queryKey[2] === prefix ? previous : undefined),
  });
  const stale = result.isPlaceholderData;
  // Asked per list (the engine keeps at most 20): the merged channels drop duplicates, and with
  // them any group only a duplicate is in. A list that fails only leaves its groups out.
  const sources = current ? [current.id] : (lists.data?.map((l) => l.id) ?? []);
  const named = useQuery<string[]>({
    queryKey: [...key, "groups", ...sources],
    enabled: sources.length > 0,
    queryFn: async ({ signal }) =>
      (
        await Promise.all(
          sources.map((list) =>
            request(engine.id, `lists/${encodeURIComponent(list)}/groups`, { signal })
              .then((response) => response.json() as Promise<string[]>)
              .catch(() => []),
          ),
        )
      ).flat(),
    retry: false,
  });
  const groups = useMemo(() => {
    const names = new Set(named.data);
    if (group !== null) names.add(group);
    return [...names].sort((a, b) => (a && b ? a.localeCompare(b) : a ? -1 : b ? 1 : 0));
  }, [named.data, group]);
  const applyText = useCallback(() => {
    const next = text.trim();
    if (next === q) return;
    setQ(next);
    setLimit(PAGE);
  }, [text, q]);
  useEffect(() => {
    const timer = setTimeout(applyText, 250);
    return () => clearTimeout(timer);
  }, [applyText]);
  function choose(value: string) {
    select(value);
    setLimit(PAGE);
    setText("");
    setQ("");
    setGroup(null);
    setError("");
    setAdding(false);
    setDialog(null);
  }
  function closeDialog() {
    setError("");
    setDialog(null);
  }
  function open(next: "rename" | "remove") {
    setError("");
    setDialog(next);
  }
  // The opener is gone once its list is, and everything is disabled while busy: then the list
  // selector takes the focus, as soon as it can.
  const selectorRef = useRef<HTMLSelectElement>(null);
  const sideRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const focusLater = useRef<{ opener: HTMLElement | null } | null>(null);
  /**
   * Only one of the two list pickers is displayed; focusing the other does nothing. Without lists
   * there is neither, so Add list takes the focus.
   */
  const focusOn = useCallback((opener: HTMLElement | null) => {
    for (const element of [opener, selectorRef.current, sideRef.current, addRef.current]) {
      element?.focus();
      if (element && document.activeElement === element) return;
    }
  }, []);
  function returnFocus(event: Event, opener: HTMLButtonElement | null) {
    event.preventDefault();
    if (busy) focusLater.current = { opener };
    else focusOn(opener);
  }
  useEffect(() => {
    if (busy || !focusLater.current) return;
    const { opener } = focusLater.current;
    focusLater.current = null;
    focusOn(opener);
  }, [busy, focusOn]);
  /** Resolves to whether the action succeeded, once the page is no longer busy. */
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function change(method: string, path: string, data?: Record<string, string>) {
    const body = data ? JSON.stringify(data) : undefined;
    if (body && new Blob([body]).size > 1048576)
      throw new Error("The dashboard accepts up to 1 MiB per import.");
    try {
      const response = await request(engine.id, path, {
        method,
        body,
        headers: body ? { "Content-Type": "application/json" } : {},
      });
      if (method === "DELETE") choose("");
      if (path === "lists") choose((await response.json()).id);
    } finally {
      await client.invalidateQueries({ queryKey: key });
    }
  }
  // From the box, not the debounced filter: an export right after typing must match it.
  const exported = new URLSearchParams(params);
  if (text.trim()) exported.set("q", text.trim());
  else exported.delete("q");
  const addresses = useAddresses(engine);
  // The engine writes the links: tell it the address, which through the dashboard (or any proxy)
  // is not the one the request reaches it at.
  const base = addresses?.selected.base ?? "";
  exported.set("base_url", base);
  const playlist = `${prefix}playlist.m3u?${exported}`;
  const link = publicUrl(base || null, playlist);
  async function download() {
    let output = await (await request(engine.id, playlist)).text();
    // An engine that ignores `base_url` wrote the address the dashboard reaches it at, which can
    // be a Docker-only host.
    if (!addresses?.baseUrl) {
      output = output.replace(/^http:\/\/[^/\r\n]+\/streams\//gm, () => `${base}/streams/`);
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([output], { type: "audio/x-mpegurl" }));
    a.download = "channels.m3u";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  async function add(form: FormData) {
    const name = String(form.get("name")).trim();
    const url = String(form.get("url")).trim();
    const file = form.get("file");
    const uploaded = file instanceof File && !!file.name;
    if (!name || !!url === uploaded)
      throw new Error("Enter a name and choose either a URL or a file.");
    if (uploaded && file.size > 1048576) throw new Error("Choose a file smaller than 1 MiB.");
    await change("POST", "lists", uploaded ? { name, content: await file.text() } : { name, url });
  }
  // An open dialog shows its own error. Without its list (removed elsewhere) none is open.
  const openDialog = current ? dialog : null;
  const message =
    (!openDialog && !adding && error) || lists.error?.message || result.error?.message;
  const count = result.data && !stale ? result.data.length : null;
  const notes = current
    ? [
        current.failed && "Refresh failed, showing saved channels.",
        current.unsupported > 0 && `${current.unsupported} unsupported skipped.`,
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  return (
    <Page
      path="/lists"
      actions={
        <>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Reload library"
            title="Reload library"
            disabled={busy}
            onClick={() => void client.invalidateQueries({ queryKey: key })}
          >
            <RefreshCw />
          </Button>
          <Button
            ref={addRef}
            disabled={!lists.data || busy}
            onClick={() => {
              setError("");
              setAdding(true);
            }}
          >
            <Plus />
            Add list
          </Button>
        </>
      }
    >
      <AddDialog
        open={adding}
        onClose={() => {
          setError("");
          setAdding(false);
        }}
        busy={busy}
        error={error}
        onCloseAutoFocus={(event) => returnFocus(event, addRef.current)}
        onAdd={(form) => void run(() => add(form))}
      />
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      {lists.isPending ? (
        <SectionText>Loading lists…</SectionText>
      ) : lists.data?.length === 0 ? (
        <SectionText>Add a list to browse channels on {engine.name}.</SectionText>
      ) : null}
      {!!lists.data?.length && (
        <div className="flex min-w-0 gap-8">
          <SideList
            label="Lists"
            current={current?.id ?? ""}
            currentRef={sideRef}
            disabled={busy}
            onSelect={choose}
            items={[
              { id: "", label: "All channels" },
              ...lists.data.map((l) => ({
                id: l.id,
                label: l.name,
                count: l.channels,
                warning: l.failed ? "Refresh failed" : undefined,
              })),
            ]}
          />
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <form
              className="flex min-w-0 flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                applyText();
              }}
            >
              <NativeSelect
                ref={selectorRef}
                className="w-full lg:hidden"
                aria-label="Channel list"
                value={current?.id ?? ""}
                onChange={(e) => choose(e.target.value)}
                disabled={busy}
              >
                <option value="">All channels</option>
                {lists.data.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} ({l.channels}){l.failed ? " · Refresh failed" : ""}
                  </option>
                ))}
              </NativeSelect>
              <div className="relative min-w-0 flex-1 basis-56">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  type="search"
                  placeholder="Find channels"
                  aria-label="Find channels"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  className="pl-8"
                />
              </div>
              {groups.some(Boolean) && (
                <NativeSelect
                  className="w-full sm:w-64"
                  aria-label="Group"
                  value={group === null ? "" : `=${group}`}
                  onChange={(e) => {
                    setGroup(e.target.value ? e.target.value.slice(1) : null);
                    setLimit(PAGE);
                  }}
                >
                  <option value="">All groups</option>
                  {groups.map((g) => (
                    <option key={g} value={`=${g}`}>
                      {g || "Ungrouped"}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </form>
            <Section
              title={current?.name ?? "All channels"}
              count={count}
              description={notes || undefined}
              actions={
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Download M3U"
                    disabled={busy}
                    onClick={() => void run(download)}
                  >
                    <Download />
                    <span>
                      Download<span className="max-sm:hidden"> M3U</span>
                    </span>
                  </Button>
                  {link && addresses && (
                    <AddressMenu addresses={addresses} size="sm">
                      <CopyButton text={link} label="Copy M3U URL" />
                    </AddressMenu>
                  )}
                  {current && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          ref={menuRef}
                          size="sm"
                          variant="ghost"
                          className="px-2"
                          aria-label={`Manage ${current.name}`}
                          disabled={busy}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {current.remote && (
                          <DropdownMenuItem
                            onSelect={() => void run(() => change("POST", `${prefix}refresh`))}
                          >
                            Refresh
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onSelect={() => open("rename")}>Rename</DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => open("remove")}>
                          Remove
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </>
              }
            >
              <p role="status" className="sr-only">
                {count === null ? "" : `${count} ${count === 1 ? "channel" : "channels"}`}
              </p>
              {result.isPending ? (
                <SectionText>Loading channels…</SectionText>
              ) : result.data?.length === 0 && !stale ? (
                <SectionText>No matching channels.</SectionText>
              ) : null}
              {/* Each row draws its top line; the first one covers the heading's. */}
              <div className="@container">
                <div
                  aria-busy={stale}
                  className="-mt-px grid grid-cols-1 gap-x-10 transition-opacity empty:hidden aria-busy:opacity-60 @4xl:grid-cols-2 @7xl:grid-cols-3"
                >
                  {result.data?.slice(0, limit).map((c, i) => {
                    const target = parseSelector(
                      c.network === "tvbus" ? `tvbus://${c.id}` : `cid:${c.id}`,
                    );
                    return (
                      <div
                        // biome-ignore lint/suspicious/noArrayIndexKey: individual lists preserve identical duplicate rows without local state.
                        key={`${c.network}-${c.id}-${i}`}
                        className={cn(
                          rowClass,
                          "flex-row items-center justify-between gap-3 border-t",
                        )}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{c.name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {[c.group, c.network].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="shrink-0"
                          disabled={!target.ok}
                          onClick={() => {
                            if (target.ok) {
                              player.play({
                                engine,
                                network: target.network,
                                selector: target.selector,
                                title: c.name,
                              });
                              void navigate({ to: "/watch" });
                            }
                          }}
                        >
                          <Play />
                          Watch
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
              {(result.data?.length ?? 0) > limit && (
                <Button variant="outline" className="mt-4" onClick={() => setLimit(limit + PAGE)}>
                  Show more
                </Button>
              )}
            </Section>
          </div>
        </div>
      )}
      {current && (
        <>
          {" "}
          <RenameDialog
            open={openDialog === "rename"}
            onClose={closeDialog}
            name={current.name}
            busy={busy}
            error={error}
            onCloseAutoFocus={(event) => returnFocus(event, menuRef.current)}
            onRename={(name) =>
              // Closed after the page is idle again, when the Rename button can take the focus.
              void run(() => change("PATCH", prefix.slice(0, -1), { name })).then(
                (renamed) => renamed && closeDialog(),
              )
            }
          />
          <RemoveDialog
            open={openDialog === "remove"}
            onClose={closeDialog}
            name={current.name}
            busy={busy}
            error={error}
            onCloseAutoFocus={(event) => returnFocus(event, menuRef.current)}
            onRemove={() => void run(() => change("DELETE", prefix.slice(0, -1)))}
          />
        </>
      )}
    </Page>
  );
}
export function ListsPage() {
  const { engine } = useEngineScope();
  return engine ? (
    <Library key={engine.id} engine={engine} />
  ) : (
    <Page path="/lists">
      <SectionText>Select an engine.</SectionText>
    </Page>
  );
}
