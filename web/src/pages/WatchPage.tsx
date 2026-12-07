import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Maximize2, PlayCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { PlayerSlot, usePlayer } from "@/components/player/PlayerProvider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Notice } from "@/features/ops/components";
import { useEngines } from "@/lib/engines";
import { streamFullName, streamLabel } from "@/lib/play/label";
import { isNetworkName, PLAY_INPUT_ID, type WatchSearch } from "@/lib/play/search";
import { DEFAULT_NETWORK } from "@/lib/play/selector";
import { useEngineScope } from "@/lib/scope";

/** Closing the player from here hands focus to the Play page's stream input. */
const focusPlayInput = () => document.getElementById(PLAY_INPUT_ID);

/**
 * A `/watch?id=...` link (the Streams monitor's Play) opens the player once the engine record is
 * known, then drops `id` and `network` from the URL so a later visit or Back does not reopen it.
 * Returns why a link was not opened.
 */
function useStreamLink(): string | null {
  const search = useSearch({ strict: false }) as WatchSearch;
  const navigate = useNavigate();
  const { engine } = useEngineScope();
  const { play } = usePlayer();
  const engineList = useEngines();
  const [problem, setProblem] = useState<string | null>(null);
  const linkedId = search.id ?? null;
  const linkedNetwork = search.network;
  const linkedScope = search.engine ?? null;
  const enginesSettled = !engineList.isPending;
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
        search: (prev: WatchSearch) => ({ engine: prev.engine }),
        replace: true,
      });
    if (linkedNetwork !== undefined && !isNetworkName(linkedNetwork)) {
      setProblem("The link names an invalid provider network, so the stream was not opened.");
      clearLink();
      return;
    }
    if (!linkedEngine) {
      if (!enginesSettled) return;
      setProblem(
        linkedScope
          ? `The link's engine "${linkedScope}" is not configured in the dashboard, so the stream was not opened.`
          : "No engine is configured in the dashboard, so the stream was not opened.",
      );
      clearLink();
      return;
    }
    setProblem(null);
    play(
      { engine: linkedEngine, network: linkedNetwork ?? DEFAULT_NETWORK, selector: linkedId },
      { returnFocus: focusPlayInput },
    );
    clearLink();
  }, [linkedId, linkedEngine, linkedNetwork, linkedScope, enginesSettled, navigate, play]);

  return problem;
}

/**
 * The stream playing in the browser, docked. Not a section: the sidebar (and the phone's More
 * sheet) link here only while a stream is open. Coming here docks a popped-out player; leaving
 * pops it out (see `PlayerHost`); closing the player goes back to Play.
 */
export function WatchPage() {
  const player = usePlayer();
  const { dock } = player;
  const navigate = useNavigate();
  const linkProblem = useStreamLink();
  const current = player.state.current;
  const poppedOut = player.mode === "popup";

  useEffect(() => {
    dock();
  }, [dock]);

  // Closing (or stopping) the player here goes back to Play, with focus on its stream input.
  const hadStream = useRef(false);
  useEffect(() => {
    if (hadStream.current && !current) {
      void navigate({ to: "/play", replace: true, state: { focusPlayInput: true } });
    }
    hadStream.current = current !== null;
  }, [current, navigate]);

  const heading = player.state.heading;
  const label = current ? streamLabel(current, heading) : null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="min-w-0 shrink-0">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Now playing
        </p>
        <h1
          className="truncate text-xl font-semibold tracking-tight"
          title={current ? streamFullName(current, heading) : undefined}
          data-testid="watch-title"
        >
          {label ?? "Nothing playing"}
        </h1>
        {current ? (
          <p className="truncate text-sm text-muted-foreground">
            In this browser, from {current.engine.name}
          </p>
        ) : null}
      </div>

      {linkProblem ? (
        <Notice tone="bad" role="alert">
          {linkProblem}
        </Notice>
      ) : null}

      {current && poppedOut ? (
        <div
          data-testid="stream-popped-out"
          className="flex min-w-0 flex-col items-start gap-2 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <p className="min-w-0 break-words text-sm text-muted-foreground">
            {label} is playing in the pop-up player.
          </p>
          <Button type="button" size="sm" variant="outline" onClick={dock}>
            <Maximize2 aria-hidden />
            Show it here
          </Button>
        </div>
      ) : null}
      {current ? <PlayerSlot /> : null}

      {!current ? (
        <Card>
          <CardHeader>
            <CardTitle>Nothing is playing in the browser</CardTitle>
            <CardDescription>
              Watch a stream from Play, Search or Streams and it shows here.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild size="sm">
              <Link to="/play">
                <PlayCircle aria-hidden />
                Go to Play
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
