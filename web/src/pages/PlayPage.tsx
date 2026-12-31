import { useNavigate, useRouterState } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";

import { HistoryPane } from "@/components/play/HistoryPane";
import { StartPanel } from "@/components/play/StartPanel";
import { type StreamAction, StreamActions } from "@/components/play/StreamActions";
import { TvbusOff } from "@/components/play/TvbusOff";
import { usePlayer } from "@/components/player/PlayerProvider";
import { Notice } from "@/features/ops/components";
import { PLAY_INPUT_ID } from "@/lib/play/search";
import { DEFAULT_NETWORK, describeKind, isBareHex, parseSelector } from "@/lib/play/selector";
import { type StreamTarget as Target, useHeadlessStart } from "@/lib/play/start";
import { useTvbusOff } from "@/lib/play/tvbus";
import { useEngineScope } from "@/lib/scope";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

export function PlayPage() {
  const inputId = PLAY_INPUT_ID;
  const messageId = useId();
  const { engine } = useEngineScope();
  const [text, setText] = useState("");
  const [asInfohash, setAsInfohash] = useState(false);
  const [touched, setTouched] = useState(false);
  const { play: playShared } = usePlayer();
  const { started, outcome, pending, start, abandon: abandonStart } = useHeadlessStart();
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  // Fetch the shared player's and the watch page's chunks while the viewer picks a stream, so
  // Watch does not wait for them before hls.js.
  useEffect(() => {
    void import("@/components/player/PlayerHost");
    void import("@/pages/WatchPage");
  }, []);

  // Closing the player on the watch page comes back here with focus for the stream input.
  const focusInput = useRouterState({ select: (state) => state.location.state.focusPlayInput });
  useEffect(() => {
    if (focusInput) inputRef.current?.focus();
  }, [focusInput]);

  // Playback belongs to the shared player, so it carries on in the pop-up after leaving the
  // watch page; it shows docked on the watch page.
  const play = useCallback(
    (target: Target) => {
      abandonStart();
      playShared(
        {
          engine: target.engine,
          network: target.network ?? DEFAULT_NETWORK,
          selector: target.selector,
          title: target.title,
        },
        { returnFocus: () => document.getElementById(PLAY_INPUT_ID) },
      );
      void navigate({ to: "/watch" });
    },
    [abandonStart, playShared, navigate],
  );

  const bare = isBareHex(text);
  const parsed = parseSelector(text, { asInfohash: bare && asInfohash });
  const tvbusOff = useTvbusOff(engine?.id ?? null, parsed.ok ? parsed.network : null);
  const showMessage = touched || text.trim() !== "";

  const startHeadless = (target: Target) => {
    void start(target);
  };

  const act = (target: Target, action: StreamAction) => {
    if (action === "watch") play(target);
    else startHeadless(target);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!parsed.ok || !engine || tvbusOff) return;
    play({ engine, network: parsed.network, selector: parsed.selector });
  };

  const formAction = (action: StreamAction) => {
    setTouched(true);
    if (!parsed.ok || !engine || tvbusOff) return;
    act({ engine, network: parsed.network, selector: parsed.selector }, action);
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
      onStartAgain={() => startHeadless(started)}
    />
  ) : null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader section={sectionFor("/play")} />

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
            placeholder="Content id, acestream:// or tvbus:// link, magnet or infohash"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={showMessage && !parsed.ok}
            aria-describedby={messageId}
            className="w-full min-w-0 rounded-md border bg-background px-3 py-2 font-mono text-sm"
          />
          <p id={messageId} aria-live="polite" className="min-h-5 text-xs break-all">
            {!showMessage ? null : parsed.ok ? (
              <span className="text-muted-foreground">
                {describeKind(parsed.kind)}: {parsed.network}/{parsed.selector}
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

        {engine && tvbusOff ? (
          <Notice tone="warn" role="status">
            <TvbusOff engine={engine} />
          </Notice>
        ) : null}

        <StreamActions
          submit
          engine={engine}
          network={parsed.ok ? parsed.network : DEFAULT_NETWORK}
          disabled={tvbusOff}
          // Watch and Start validate on click and say why; VLC needs a valid stream.
          selector={parsed.ok ? parsed.selector : null}
          startDisabled={pending}
          onAction={formAction}
        />
        <p className="text-xs text-muted-foreground">
          Watch in browser plays it on its Now playing page. Start headless warms it up on the
          engine with no viewer, for a player or a cast later. Open in VLC hands VLC the engine's
          address. TVBus channels (tvbus://) are experimental and need TVBus on in the engine.
        </p>
      </form>

      {startPanel}

      <HistoryPane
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
    </div>
  );
}
