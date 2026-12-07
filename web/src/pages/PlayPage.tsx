import { useNavigate, useSearch } from "@tanstack/react-router";
import { Play, Power } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";

import { SearchPanel } from "@/components/play/SearchPanel";
import { StartPanel } from "@/components/play/StartPanel";
import { PlayerSlot, usePlayer } from "@/components/player/PlayerProvider";
import { Button } from "@/components/ui/button";
import { Notice } from "@/features/ops/components";
import { type Engine, useEngines } from "@/lib/engines";
import { type StartOutcome, startStream, useEngineFeatures } from "@/lib/play/api";
import { isNetworkName, type PlaySearch } from "@/lib/play/search";
import { DEFAULT_NETWORK, describeKind, isBareHex, parseSelector } from "@/lib/play/selector";
import { useEngineScope } from "@/lib/scope";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

interface Target {
  engine: Engine;
  selector: string;
  /** Provider network; the default one unless a link named another. */
  network?: string;
}

/** Picks the engine in All-engines scope: the viewer's choice, else the first reachable one. */
function useTargetEngine(): {
  engine: Engine | null;
  picker: boolean;
  engines: Engine[];
  pick: (id: string) => void;
} {
  const { engineId, engine } = useEngineScope();
  const engines = useEngines().data?.engines ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  if (engineId !== null) return { engine, picker: false, engines, pick: setPicked };
  const chosen =
    engines.find((item) => item.id === picked) ??
    engines.find((item) => item.reachable) ??
    engines[0] ??
    null;
  return { engine: chosen, picker: true, engines, pick: setPicked };
}

function SearchSection({
  engine,
  onPick,
}: {
  engine: Engine;
  onPick: (selector: string, action: "play" | "start") => void;
}) {
  const features = useEngineFeatures(engine.id);
  if (features.isPending) return null;
  if (features.isError) {
    return (
      <p className="text-sm text-muted-foreground">
        {engine.name} does not report its features (GET /engine), so search is hidden.
      </p>
    );
  }
  if (!features.data.search) {
    return (
      <p data-testid="search-off" className="text-sm text-muted-foreground">
        Search is off on {engine.name}. Set OUTPACE_COMPAT_ACESTREAM_SERVICES=1 on the engine to
        enable it.
      </p>
    );
  }
  return <SearchPanel key={engine.id} engine={engine} onPick={onPick} />;
}

export function PlayPage() {
  const inputId = useId();
  const messageId = useId();
  const { engine, picker, engines, pick } = useTargetEngine();
  const [text, setText] = useState("");
  const [asInfohash, setAsInfohash] = useState(false);
  const [touched, setTouched] = useState(false);
  const player = usePlayer();
  const [started, setStarted] = useState<Target | null>(null);
  const [outcome, setOutcome] = useState<StartOutcome | null>(null);
  const [pending, setPending] = useState(false);
  /** Why a `/play?id=...` link was not opened. */
  const [linkProblem, setLinkProblem] = useState<string | null>(null);
  /** The latest start request. A newer start, a Play or leaving the page abandons it. */
  const startRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => startRef.current?.abort(), []);
  // Fetch the shared player's chunk while the viewer picks a stream, so Play does not wait for it
  // before hls.js.
  useEffect(() => {
    void import("@/components/player/PlayerHost");
  }, []);
  // Playback belongs to the shared player, so it carries on in the pop-up after leaving the page.
  const { play: playShared } = player;
  const playTarget = useCallback(
    (target: Target) =>
      playShared(
        {
          engine: target.engine,
          network: target.network ?? DEFAULT_NETWORK,
          selector: target.selector,
        },
        { returnFocus: () => inputRef.current },
      ),
    [playShared],
  );

  // A link such as the Streams monitor's Play (`/play?engine=home&id=...`) opens the player
  // once the engine record is known, then drops `id` and `network` from the URL so a later
  // visit or Back does not reopen it.
  const search = useSearch({ strict: false }) as PlaySearch;
  const navigate = useNavigate();
  const linkedId = search.id ?? null;
  const linkedNetwork = search.network;
  const linkedEngine = linkedId ? engine : null;
  const enginesSettled = !useEngines().isPending;
  const linkedScope = search.engine ?? null;
  useEffect(() => {
    if (!linkedId) return;
    const clearLink = () =>
      void navigate({
        to: ".",
        search: (prev: PlaySearch) => ({ engine: prev.engine }),
        replace: true,
      });
    if (linkedNetwork !== undefined && !isNetworkName(linkedNetwork)) {
      setLinkProblem("The link names an invalid provider network, so the stream was not opened.");
      clearLink();
      return;
    }
    if (!linkedEngine) {
      if (!enginesSettled) return;
      setLinkProblem(
        linkedScope
          ? `The link's engine "${linkedScope}" is not configured in the dashboard, so the stream was not opened.`
          : "No engine is configured in the dashboard, so the stream was not opened.",
      );
      clearLink();
      return;
    }
    setLinkProblem(null);
    startRef.current?.abort();
    startRef.current = null;
    setPending(false);
    setText(linkedId);
    setAsInfohash(false);
    setStarted(null);
    playTarget({ engine: linkedEngine, selector: linkedId, network: linkedNetwork });
    clearLink();
  }, [linkedId, linkedEngine, linkedNetwork, linkedScope, enginesSettled, navigate, playTarget]);

  const bare = isBareHex(text);
  const parsed = parseSelector(text, { asInfohash: bare && asInfohash });
  const showMessage = touched || text.trim() !== "";

  /** Abandons the start in flight, so its answer can no longer land on a newer view. */
  const abandonStart = () => {
    startRef.current?.abort();
    startRef.current = null;
    setPending(false);
  };

  const play = (target: Target) => {
    setLinkProblem(null);
    abandonStart();
    setStarted(null);
    playTarget(target);
  };

  const start = async (target: Target) => {
    setLinkProblem(null);
    abandonStart();
    const controller = new AbortController();
    startRef.current = controller;
    // Warming a stream up replaces the player, as opening another stream did before.
    player.close();
    setStarted(target);
    setOutcome(null);
    setPending(true);
    let result: StartOutcome;
    try {
      result = await startStream(
        target.engine.id,
        DEFAULT_NETWORK,
        target.selector,
        controller.signal,
      );
    } catch {
      return; // Abandoned.
    }
    if (startRef.current !== controller) return;
    startRef.current = null;
    setOutcome(result);
    setPending(false);
  };

  const submit = (action: "play" | "start") => (event?: FormEvent) => {
    event?.preventDefault();
    setTouched(true);
    if (!parsed.ok || !engine) return;
    const target = { engine, selector: parsed.selector };
    if (action === "play") play(target);
    else void start(target);
  };

  const pickResult = (selector: string, action: "play" | "start") => {
    if (!engine) return;
    setText(selector);
    setAsInfohash(false);
    const target = { engine, selector };
    if (action === "play") play(target);
    else void start(target);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader section={sectionFor("/play")} />

      {linkProblem ? (
        <Notice tone="bad" role="alert">
          {linkProblem}
        </Notice>
      ) : null}

      <form
        onSubmit={submit("play")}
        aria-label="Play a stream"
        className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
      >
        {picker ? (
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            <span className="font-medium">Engine</span>
            <select
              value={engine?.id ?? ""}
              onChange={(event) => pick(event.target.value)}
              className="min-w-0 rounded-md border bg-background px-3 py-2 text-sm"
            >
              {engines.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                  {item.reachable ? "" : " (unreachable)"}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {engine && !engine.reachable ? (
          <p className="text-sm text-warning">{engine.name} is unreachable right now.</p>
        ) : null}

        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={inputId} className="text-sm font-medium">
            Stream
          </label>
          <input
            ref={inputRef}
            id={inputId}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onBlur={() => setTouched(true)}
            placeholder="Content id, acestream:// link, magnet or infohash"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={showMessage && !parsed.ok}
            aria-describedby={messageId}
            className="w-full min-w-0 rounded-md border bg-background px-3 py-2 font-mono text-sm"
          />
          <p id={messageId} aria-live="polite" className="min-h-5 text-xs break-all">
            {!showMessage ? null : parsed.ok ? (
              <span className="text-muted-foreground">
                {describeKind(parsed.kind)}: {DEFAULT_NETWORK}/{parsed.selector}
              </span>
            ) : (
              <span className="text-destructive">{parsed.message}</span>
            )}
          </p>
          {bare ? (
            <label className="flex items-start gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={asInfohash}
                onChange={(event) => setAsInfohash(event.target.checked)}
                className="mt-0.5"
              />
              <span>
                Treat as an infohash. A bare id is a content id; infohashes can also be written
                ih:&lt;hash&gt;.
              </span>
            </label>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!engine}>
            <Play aria-hidden />
            Play
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!engine || pending}
            onClick={() => submit("start")()}
          >
            <Power aria-hidden />
            Start
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Play watches it here. Start warms it up on the engine with no viewer, for a player or a
          cast later.
        </p>
      </form>

      {player.state.current ? <PlayerSlot /> : null}

      {started ? (
        <StartPanel
          key={`${started.engine.id}/${started.selector}`}
          engine={started.engine}
          network={DEFAULT_NETWORK}
          selector={started.selector}
          outcome={outcome}
          pending={pending}
          onPlay={() => play(started)}
          onStartAgain={() => void start(started)}
        />
      ) : null}

      {engine ? <SearchSection engine={engine} onPick={pickResult} /> : null}
    </div>
  );
}
