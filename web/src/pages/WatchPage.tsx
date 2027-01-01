import { Link, useNavigate, useRouterState, useSearch } from "@tanstack/react-router";
import { Maximize2, PlayCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { panelClass } from "@/components/layout/Page";
import { PlayerSlot, usePlayer } from "@/components/player/PlayerProvider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Notice } from "@/features/ops/components";
import { useEngines } from "@/lib/engines";
import { streamFullName, streamLabel } from "@/lib/play/label";
import { isNetworkName, PLAY_INPUT_ID, type WatchSearch } from "@/lib/play/search";
import { DEFAULT_NETWORK } from "@/lib/play/selector";
import { initialPlayerState } from "@/lib/player-controller";
import { useEngineScope } from "@/lib/scope";
import { cn } from "@/lib/utils";

/** Closing the player from here hands focus to the Play page's stream input. */
const focusPlayInput = () => document.getElementById(PLAY_INPUT_ID);

/**
 * A `/watch?id=...` link (the Overview's Play) opens the player once the engine record is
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
 * Keeps the stream on screen in this page's history entry, which survives a reload, and plays it
 * again after one. The URL stays clean. Only a fresh page restores it: going back to `/watch`
 * after closing a stream does not reopen it.
 */
function useReloadedStream() {
  const { state, play } = usePlayer();
  const navigate = useNavigate();
  const { data } = useEngines();
  const watching = useRouterState({ select: ({ location }) => location.state.watching });
  const linked = (useSearch({ strict: false }) as WatchSearch).id !== undefined;
  const { players, stack, docked } = state;
  const shownId = docked ?? stack.at(-1);
  const shown = players.find((item) => item.id === shownId);
  const engine = shown?.engine.id;
  const { network, selector, title } = shown ?? {};
  const fresh = state.next === initialPlayerState.next;

  useEffect(() => {
    // A link waits for its own handling, which also clears it from the URL.
    if (linked || !engine || !network || !selector) return;
    if (
      watching?.engine === engine &&
      watching.network === network &&
      watching.selector === selector
    ) {
      return;
    }
    void navigate({
      to: ".",
      search: (prev: WatchSearch) => ({ engine: prev.engine }),
      state: { watching: { engine, network, selector, title } },
      replace: true,
    });
  }, [linked, engine, network, selector, title, watching, navigate]);

  useEffect(() => {
    if (linked || !fresh || !watching) return;
    const target = data?.engines.find((item) => item.id === watching.engine);
    if (target) play({ ...watching, engine: target }, { returnFocus: focusPlayInput });
  }, [linked, fresh, watching, data, play]);
}

/**
 * A stream playing in the browser, docked. Not a section: the sidebar (and the phone's More
 * sheet) link here only while a stream is open. Coming here docks the front player; leaving pops
 * it out (see `PlayerWindow`); closing it goes back to Play.
 */
export function WatchPage() {
  const player = usePlayer();
  const { dock } = player;
  const navigate = useNavigate();
  const linkProblem = useStreamLink();
  useReloadedStream();
  const { players, docked: dockedId } = player.state;
  const docked = players.find((item) => item.id === dockedId) ?? null;

  // Only on arrival: after Pop out here, the player stays out.
  useEffect(() => dock(), [dock]);

  // Closing (or stopping) the docked player, or the last one, goes back to Play, with focus on
  // its stream input. Pop-ups still open carry on there.
  const shown = useRef<{ docked: number | null; any: boolean }>({ docked: null, any: false });
  useEffect(() => {
    const { docked: last, any } = shown.current;
    const closed = last !== null && !players.some((item) => item.id === last);
    if (closed || (any && players.length === 0)) {
      void navigate({ to: "/play", replace: true, state: { focusPlayInput: true } });
    }
    shown.current = { docked: dockedId, any: players.length > 0 };
  }, [players, dockedId, navigate]);

  return (
    // From `md` the main area has a bounded height: the page fills it and the docked player
    // takes all of it but its one title line and the stats strip.
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {linkProblem ? (
        <Notice tone="bad" role="alert">
          {linkProblem}
        </Notice>
      ) : null}

      {docked ? (
        <PlayerSlot className="flex min-h-0 flex-1 flex-col" />
      ) : players.length > 0 ? (
        <section data-testid="stream-popped-out" data-panel className={cn(panelClass, "py-3")}>
          <h1 className="text-base font-semibold tracking-tight">Playing in a pop-up</h1>
          <ul className="mt-1 flex min-w-0 flex-col divide-y">
            {players.map((item) => (
              <li key={item.id} className="flex min-w-0 items-center gap-3 py-2">
                <span className="flex min-w-0 flex-1 flex-col" title={streamFullName(item)}>
                  <span className="truncate text-sm font-medium">{streamLabel(item)}</span>
                  <span className="truncate text-xs text-muted-foreground">{item.engine.name}</span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`Show it here: ${streamLabel(item)}`}
                  onClick={() => dock(item.id)}
                >
                  <Maximize2 aria-hidden />
                  Show it here
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {players.length === 0 ? (
        <Card>
          <CardHeader>
            <h1 data-slot="card-title" className="font-semibold leading-none">
              Nothing is playing in the browser
            </h1>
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
