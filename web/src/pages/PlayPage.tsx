import { useNavigate, useRouterState } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";

import { Page } from "@/components/layout/Page";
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
    <Page path="/play">
      <form
        onSubmit={submit}
        aria-label="Play a stream"
        className="flex min-w-0 max-w-4xl flex-col gap-2"
      >
        {engine && !engine.reachable ? (
          <p className="text-sm text-warning">{engine.name} is unreachable right now.</p>
        ) : null}

        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={inputId} className="text-sm font-medium">
            Stream
          </label>
          <div className="flex min-w-0 flex-col gap-2 xl:flex-row">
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
              className="h-9 w-full min-w-0 rounded-md border bg-background px-3 font-mono text-sm xl:flex-1"
            />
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
          </div>
          <p id={messageId} aria-live="polite" className="min-h-5 text-xs [overflow-wrap:anywhere]">
            {!showMessage ? (
              <span className="text-muted-foreground">
                Start headless keeps a stream warm on the engine for about a minute, with no viewer.
              </span>
            ) : parsed.ok ? (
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
    </Page>
  );
}
