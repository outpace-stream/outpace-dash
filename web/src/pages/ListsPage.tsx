import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Download, Play, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { usePlayer } from "@/components/player/PlayerProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

function Library({ engine }: { engine: Engine }) {
  const client = useQueryClient();
  const player = usePlayer();
  const navigate = useNavigate();
  const [id, select] = useState("");
  const [filter, setFilter] = useState({ q: "", group: "" });
  const [limit, setLimit] = useState(40);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const key = ["library", engine.id];
  const lists = useQuery<List[]>({
    queryKey: [...key, "lists"],
    queryFn: async ({ signal }) => (await request(engine.id, "lists", { signal })).json(),
    retry: false,
  });
  const current = lists.data?.find((l) => l.id === id);
  const prefix = current ? `lists/${encodeURIComponent(current.id)}/` : "";
  const params = new URLSearchParams();
  if (filter.q) params.set("q", filter.q);
  if (filter.group) params.set("group", filter.group);
  const suffix = params.size ? `?${params}` : "";
  const result = useQuery<Channel[]>({
    queryKey: [...key, prefix, suffix],
    enabled: !!lists.data?.length,
    queryFn: async ({ signal }) =>
      (await request(engine.id, `${prefix}channels${suffix}`, { signal })).json(),
    retry: false,
    gcTime: 0,
  });
  function choose(value: string) {
    select(value);
    setLimit(40);
    setFilter({ q: "", group: "" });
    setError("");
    setAdding(false);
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
  const message = error || lists.error?.message || result.error?.message;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-10 min-w-0 max-w-full flex-1 rounded-md border bg-card px-3 text-sm"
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
        </select>
        <Button
          variant="outline"
          aria-label="Reload library"
          disabled={busy}
          onClick={() => void client.invalidateQueries({ queryKey: key })}
        >
          <RefreshCw />
        </Button>
        <Button disabled={!lists.data || busy} onClick={() => setAdding(!adding)}>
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
          <span className="text-muted-foreground">
            {current.channels} channels · {current.unsupported} skipped
          </span>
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
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => {
              const name = window.prompt("List name", current.name)?.trim();
              if (name) void run(() => change("PATCH", prefix.slice(0, -1), { name }));
            }}
          >
            Rename
          </Button>
          <Button
            disabled={busy}
            variant="outline"
            onClick={() => {
              if (window.confirm(`Remove ${current.name} and its saved channels?`))
                void run(() => change("DELETE", prefix.slice(0, -1)));
            }}
          >
            Remove
          </Button>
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
            key={id}
            className="grid min-w-0 gap-2 sm:grid-cols-[1fr_1fr_auto]"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              setFilter({
                q: String(data.get("q")).trim(),
                group: String(data.get("group")).trim(),
              });
              setLimit(40);
            }}
          >
            <Input type="search" name="q" placeholder="Find channels" aria-label="Find channels" />
            <Input name="group" placeholder="Exact group name" aria-label="Group" />
            <Button>Search</Button>
          </form>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={busy} onClick={() => void run(download)}>
              <Download />
              Download M3U
            </Button>
            {link && (
              <Button
                variant="outline"
                onClick={() => void run(() => navigator.clipboard.writeText(link))}
              >
                Copy M3U URL
              </Button>
            )}
          </div>
          {result.isPending ? (
            <p>Loading channels…</p>
          ) : result.data?.length === 0 ? (
            <p>No matching channels.</p>
          ) : null}
          <div className="divide-y rounded-xl border bg-card">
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
