import { useNavigate, useSearch } from "@tanstack/react-router";
import { Maximize2, MonitorPlay } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";

import { HistoryPane } from "@/components/play/HistoryPane";
import { SearchPanel } from "@/components/play/SearchPanel";
import { StartPanel } from "@/components/play/StartPanel";
import { type StreamAction, StreamActions } from "@/components/play/StreamActions";
import { PlayerSlot, usePlayer } from "@/components/player/PlayerProvider";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Notice } from "@/features/ops/components";
import { type Engine, useEngines } from "@/lib/engines";
import { type StartOutcome, startStream, useEngineFeatures } from "@/lib/play/api";
import { isNetworkName, type PlaySearch, type PlayTab } from "@/lib/play/search";
import { DEFAULT_NETWORK, describeKind, isBareHex, parseSelector } from "@/lib/play/selector";
import { useEngineScope } from "@/lib/scope";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

interface Target {
  engine: Engine;
  selector: string;
  /** Provider network; the default one unless a link named another. */
  network?: string;
  /** A name for the player's header and the stream tab, when one is known. */
  title?: string;
}

/** A short label for a stream without a known name: its id, shortened in the middle. */
function shortSelector(selector: string): string {
  return selector.length > 20 ? `${selector.slice(0, 12)}…${selector.slice(-6)}` : selector;
}

function SearchSection({
  engine,
  onPick,
  startPending,
}: {
  engine: Engine;
  onPick: (selector: string, action: StreamAction, title: string) => void;
  startPending: boolean;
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
  return (
    <SearchPanel key={engine.id} engine={engine} onPick={onPick} startPending={startPending} />
  );
}

export function PlayPage() {
  const inputId = useId();
  const messageId = useId();
  const { engine } = useEngineScope();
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
          title: target.title,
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
  const engineList = useEngines();
  const enginesSettled = !engineList.isPending;
  const linkedScope = search.engine ?? null;
  // A link naming an engine opens only on that engine, never on the fallback one.
  const linkedEngine = !linkedId
    ? null
    : linkedScope === null
      ? engine
      : (engineList.data?.engines.find((item) => item.id === linkedScope) ?? null);
  useEffect(() => {
    if (!linkedId) return;
    const clearLink = () =>
      void navigate({
        to: ".",
        search: (prev: PlaySearch) => ({ engine: prev.engine, tab: prev.tab }),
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
    void navigate({
      to: ".",
      search: (prev: PlaySearch) => ({ engine: prev.engine, tab: "stream" as const }),
      replace: true,
    });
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

  const current = player.state.current;
  const features = useEngineFeatures(engine?.id ?? null);
  const searchOn = features.data?.search === true;
  const searchOffReason = !engine
    ? "No engine selected"
    : features.isPending
      ? undefined
      : features.isError
        ? `${engine.name} does not report its features, so search is unavailable`
        : !searchOn
          ? `Search is off on ${engine.name} (OUTPACE_COMPAT_ACESTREAM_SERVICES=1 turns it on)`
          : undefined;
  const poppedOut = player.mode === "popup";
  // Without a `tab` param the open stream's tab shows while the stream is docked; a player in the
  // pop-up (after Pop out, or after leaving this page) stays there, so Play shows instead.
  const tab: PlayTab =
    search.tab === "stream"
      ? current
        ? "stream"
        : "play"
      : (search.tab ?? (current && !player.state.poppedOut ? "stream" : "play"));
  const { dock } = player;
  const setTab = useCallback(
    (next: PlayTab) => {
      // Choosing the stream's tab brings the player back from the pop-up, like Expand.
      if (next === "stream") dock();
      void navigate({
        to: ".",
        search: (prev: PlaySearch) => ({ engine: prev.engine, tab: next }),
        replace: true,
      });
    },
    [navigate, dock],
  );

  // Closing the player shows the Play tab again; focus goes back to its input once it is visible
  // (it was hidden with its tab when the player asked for it).
  const hadStream = useRef(false);
  useEffect(() => {
    const active = document.activeElement;
    if (hadStream.current && !current && tab === "play" && (!active || active === document.body)) {
      inputRef.current?.focus();
    }
    hadStream.current = current !== null;
  }, [current, tab]);

  const play = (target: Target) => {
    setLinkProblem(null);
    abandonStart();
    setStarted(null);
    playTarget(target);
    setTab("stream");
  };

  const start = async (target: Target) => {
    setLinkProblem(null);
    abandonStart();
    const controller = new AbortController();
    startRef.current = controller;
    setStarted(target);
    setOutcome(null);
    setPending(true);
    let result: StartOutcome;
    try {
      result = await startStream(
        target.engine.id,
        target.network ?? DEFAULT_NETWORK,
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

  const act = (target: Target, action: StreamAction) => {
    if (action === "watch") play(target);
    else void start(target);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!parsed.ok || !engine) return;
    play({ engine, selector: parsed.selector });
  };

  const formAction = (action: StreamAction) => {
    setTouched(true);
    if (!parsed.ok || !engine) return;
    act({ engine, selector: parsed.selector }, action);
  };

  const startPanel = started ? (
    <StartPanel
      key={`${started.engine.id}/${started.network ?? DEFAULT_NETWORK}/${started.selector}`}
      engine={started.engine}
      network={started.network ?? DEFAULT_NETWORK}
      selector={started.selector}
      outcome={outcome}
      pending={pending}
      onPlay={() => play(started)}
      onStartAgain={() => void start(started)}
    />
  ) : null;

  const heading = player.state.heading;
  const streamLabel = current
    ? (current.title ??
      (heading && heading !== current.selector ? heading : shortSelector(current.selector)))
    : null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader section={sectionFor("/play")} />

      {linkProblem ? (
        <Notice tone="bad" role="alert">
          {linkProblem}
        </Notice>
      ) : null}

      <Tabs value={tab} onValueChange={(value) => setTab(value as PlayTab)}>
        <TabsList aria-label="Watch" className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="play">Play</TabsTrigger>
          <span title={searchOffReason} className="inline-flex h-full">
            <TabsTrigger value="search" disabled={!searchOn && tab !== "search"}>
              Search
            </TabsTrigger>
          </span>
          {current && streamLabel ? (
            <TabsTrigger
              value="stream"
              data-testid="stream-tab"
              title={current.title ? `${current.title} (${current.selector})` : current.selector}
              className="min-w-0 max-w-56"
            >
              <MonitorPlay aria-hidden className="size-4" />
              <span className="truncate">{streamLabel}</span>
            </TabsTrigger>
          ) : null}
        </TabsList>

        {/* Play and Search stay mounted (hidden) so their input and results survive a tab switch;
            the stream tab mounts its player slot only while it shows. */}
        <TabsContent
          value="play"
          forceMount
          className="flex flex-col gap-4 data-[state=inactive]:hidden"
        >
          <form
            onSubmit={submit}
            aria-label="Play a stream"
            className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4"
          >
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

            <StreamActions
              submit
              engine={engine}
              network={DEFAULT_NETWORK}
              // Watch and Start validate on click and say why; VLC needs a valid stream.
              selector={parsed.ok ? parsed.selector : null}
              startDisabled={pending}
              onAction={formAction}
            />
            <p className="text-xs text-muted-foreground">
              Watch in browser plays it here, in its own tab. Start headless warms it up on the
              engine with no viewer, for a player or a cast later. Open in VLC hands VLC the
              engine's address.
            </p>
          </form>

          {tab === "play" ? startPanel : null}

          <HistoryPane
            active={tab === "play"}
            startPending={pending}
            onAction={(rowEngine, entry, action) =>
              act(
                {
                  engine: rowEngine,
                  network: entry.network,
                  selector: entry.id,
                  title: entry.name ?? undefined,
                },
                action,
              )
            }
          />
        </TabsContent>

        <TabsContent
          value="search"
          forceMount
          className="flex flex-col gap-4 data-[state=inactive]:hidden"
        >
          {tab === "search" ? startPanel : null}
          {engine ? (
            <SearchSection
              engine={engine}
              startPending={pending}
              onPick={(selector, action, title) => act({ engine, selector, title }, action)}
            />
          ) : null}
        </TabsContent>

        <TabsContent value="stream" className="flex flex-col gap-3">
          {current && poppedOut ? (
            <div
              data-testid="stream-popped-out"
              className="flex min-w-0 flex-col items-start gap-2 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-sm text-muted-foreground">
                {streamLabel} is playing in the pop-up player.
              </p>
              <Button type="button" size="sm" variant="outline" onClick={dock}>
                <Maximize2 aria-hidden />
                Show it here
              </Button>
            </div>
          ) : null}
          {current ? <PlayerSlot /> : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
