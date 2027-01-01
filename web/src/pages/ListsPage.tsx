import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Download, Link, Play, Plus, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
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
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { Engine } from "@/lib/engines";
import { proxyUrl, publicUrl } from "@/lib/play/api";
import { parseSelector } from "@/lib/play/selector";
import { useEngineScope } from "@/lib/scope";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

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
}

function DialogError({ error }: { error: string }) {
  return error ? (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  ) : null;
}

/** Stays open until the engine accepts the name, so a failure keeps what was typed. */
function RenameDialog({
  open,
  onClose,
  name,
  busy,
  error,
  onRename,
}: ListDialogProps & { onRename: (name: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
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
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={busy}>{busy ? "Renaming…" : "Rename"}</Button>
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
  onRemove,
}: ListDialogProps & { onRemove: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            This removes the list and its saved channels from the engine.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <DialogError error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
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

function Library({ engine }: { engine: Engine }) {
  const client = useQueryClient();
  const player = usePlayer();
  const navigate = useNavigate();
  const [id, select] = useState("");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  // null shows every group; the empty string is the engine's name for ungrouped channels.
  const [group, setGroup] = useState<string | null>(null);
  const [limit, setLimit] = useState(40);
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
  const channels = (search: string) => ({
    queryKey: [...key, prefix, search],
    enabled: !!lists.data?.length,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Channel[]> =>
      (await request(engine.id, `${prefix}channels${search}`, { signal })).json(),
    retry: false,
    gcTime: 0,
  });
  const result = useQuery({
    ...channels(suffix),
    // Keep the rows on screen while a new filter loads, but never another list's rows.
    placeholderData: (previous, query) => (query?.queryKey[2] === prefix ? previous : undefined),
  });
  // The unfiltered channels name the groups. Without a filter this is the same request.
  const all = useQuery(channels(""));
  const groups = useMemo(() => {
    const names = new Set(all.data?.map((c) => c.group));
    if (group !== null) names.add(group);
    return [...names].sort((a, b) => (a && b ? a.localeCompare(b) : a ? -1 : b ? 1 : 0));
  }, [all.data, group]);
  const applyText = useCallback(() => {
    const next = text.trim();
    if (next === q) return;
    setQ(next);
    setLimit(40);
  }, [text, q]);
  useEffect(() => {
    const timer = setTimeout(applyText, 250);
    return () => clearTimeout(timer);
  }, [applyText]);
  function choose(value: string) {
    select(value);
    setLimit(40);
    setText("");
    setQ("");
    setGroup(null);
    setError("");
    setAdding(false);
    setDialog(null);
  }
  function open(next: "rename" | "remove") {
    setError("");
    setDialog(next);
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Request failed.");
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
  const playlist = `${prefix}playlist.m3u${suffix}`;
  const link = publicUrl(engine.publicUrl, playlist);
  async function download() {
    const text = await (await request(engine.id, playlist)).text();
    // A private engine may use a Docker-only host. Give the player the dashboard's stream routes.
    const base =
      engine.publicUrl?.replace(/\/+$/, "") ??
      location.origin + proxyUrl(engine.id, "").slice(0, -1);
    const output = text.replace(/^http:\/\/[^/\r\n]+\/streams\//gm, () => `${base}/streams/`);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([output], { type: "audio/x-mpegurl" }));
    a.download = "channels.m3u";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  // An open dialog shows its own error.
  const message = (!dialog && error) || lists.error?.message || result.error?.message;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect
          className="w-64 flex-1 sm:max-w-sm"
          aria-label="Channel list"
          value={current?.id ?? ""}
          onChange={(e) => choose(e.target.value)}
          disabled={busy}
        >
          <option value="">All channels</option>
          {lists.data?.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name} ({l.channels}){l.failed ? " · Refresh failed" : ""}
            </option>
          ))}
        </NativeSelect>
        <Button
          variant="outline"
          size="icon"
          aria-label="Reload library"
          title="Reload library"
          disabled={busy}
          onClick={() => void client.invalidateQueries({ queryKey: key })}
        >
          <RefreshCw />
        </Button>
        <Button
          className="sm:ml-auto"
          disabled={!lists.data || busy}
          onClick={() => setAdding(!adding)}
        >
          <Plus />
          Add list
        </Button>
      </div>
      {message && (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      )}
      {adding && (
        <form
          className="grid gap-3 rounded-xl border bg-card p-4"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            void run(async () => {
              const name = String(form.get("name")).trim();
              const url = String(form.get("url")).trim();
              const file = form.get("file");
              const uploaded = file instanceof File && !!file.name;
              if (!name || !!url === uploaded)
                throw new Error("Enter a name and choose either a URL or a file.");
              if (uploaded && file.size > 1048576)
                throw new Error("Choose a file smaller than 1 MiB.");
              await change(
                "POST",
                "lists",
                uploaded ? { name, content: await file.text() } : { name, url },
              );
            });
          }}
        >
          <Input
            name="name"
            required
            maxLength={128}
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
          <div className="flex gap-2">
            <Button disabled={busy}>Import</Button>
            <Button type="button" variant="outline" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {current && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {current.unsupported > 0 && (
            <span className="w-full text-muted-foreground sm:w-auto">
              {current.unsupported} unsupported skipped
            </span>
          )}
          {current.failed && <span>Refresh failed. Showing saved channels.</span>}
          {current.remote && (
            <Button
              disabled={busy}
              variant="outline"
              onClick={() => void run(() => change("POST", `${prefix}refresh`))}
            >
              Refresh
            </Button>
          )}
          <Button disabled={busy} variant="outline" onClick={() => open("rename")}>
            Rename
          </Button>
          <Button disabled={busy} variant="outline" onClick={() => open("remove")}>
            Remove
          </Button>
          <RenameDialog
            open={dialog === "rename"}
            onClose={() => setDialog(null)}
            name={current.name}
            busy={busy}
            error={error}
            onRename={(name) =>
              void run(async () => {
                await change("PATCH", prefix.slice(0, -1), { name });
                setDialog(null);
              })
            }
          />
          <RemoveDialog
            open={dialog === "remove"}
            onClose={() => setDialog(null)}
            name={current.name}
            busy={busy}
            error={error}
            onRemove={() => void run(() => change("DELETE", prefix.slice(0, -1)))}
          />
        </div>
      )}
      {lists.isPending ? (
        <p>Loading lists…</p>
      ) : lists.data?.length === 0 ? (
        <p className="text-muted-foreground">Add a list to browse channels on {engine.name}.</p>
      ) : null}
      {!!lists.data?.length && (
        <>
          <form
            className="flex min-w-0 flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              applyText();
            }}
          >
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
                  setLimit(40);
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
          <div className="flex flex-wrap items-center gap-2">
            <p role="status" className="w-full text-sm text-muted-foreground sm:mr-auto sm:w-auto">
              {result.data &&
                `${result.data.length} ${result.data.length === 1 ? "channel" : "channels"}`}
            </p>
            <Button variant="outline" disabled={busy} onClick={() => void run(download)}>
              <Download />
              Download M3U
            </Button>
            {link && (
              <Button
                variant="outline"
                onClick={() => void run(() => navigator.clipboard.writeText(link))}
              >
                <Link />
                Copy M3U URL
              </Button>
            )}
          </div>
          {result.isPending ? (
            <p>Loading channels…</p>
          ) : result.data?.length === 0 ? (
            <p>No matching channels.</p>
          ) : null}
          <div className="divide-y rounded-xl border bg-card empty:hidden">
            {result.data?.slice(0, limit).map((c, i) => {
              const target = parseSelector(
                c.network === "tvbus" ? `tvbus://${c.id}` : `cid:${c.id}`,
              );
              return (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: individual lists preserve identical duplicate rows without local state.
                  key={`${c.network}-${c.id}-${i}`}
                  className="flex items-center justify-between gap-3 p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.name}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {[c.group, c.network].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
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
          {(result.data?.length ?? 0) > limit && (
            <Button variant="outline" onClick={() => setLimit(limit + 40)}>
              Show more
            </Button>
          )}
        </>
      )}
    </div>
  );
}
export function ListsPage() {
  const { engine } = useEngineScope();
  return (
    <div className="grid min-w-0 gap-4">
      <PageHeader section={sectionFor("/lists")} />
      {engine ? <Library key={engine.id} engine={engine} /> : <p>Select an engine.</p>}
    </div>
  );
}
