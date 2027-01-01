import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { SearchPanel } from "@/components/play/SearchPanel";
import { StartPanel } from "@/components/play/StartPanel";
import type { StreamAction } from "@/components/play/StreamActions";
import { usePlayer } from "@/components/player/PlayerProvider";
import type { Engine } from "@/lib/engines";
import { PLAY_INPUT_ID } from "@/lib/play/search";
import { DEFAULT_NETWORK } from "@/lib/play/selector";
import { type StreamTarget, useHeadlessStart } from "@/lib/play/start";
import { fetchSearchSources } from "@/lib/play/stream-search";
import { useEngineScope } from "@/lib/scope";
import { PageHeader, sectionFor } from "@/pages/SectionPage";

function SearchSection({
  engine,
  onPick,
  startPending,
}: {
  engine: Engine;
  onPick: (target: StreamTarget, action: StreamAction) => void;
  startPending: boolean;
}) {
  const sources = useQuery({
    queryKey: ["play", "search-sources", engine.id],
    queryFn: ({ signal }) => fetchSearchSources(engine.id, signal),
    staleTime: 60_000,
    retry: false,
  });
  if (sources.isPending) return null;
  if (sources.isError) {
    return (
      <p data-testid="search-off" className="text-sm text-muted-foreground">
        {engine.name} does not report whether search is available, so search is hidden.
      </p>
    );
  }
  const all = sources.data.sources;
  if (!all.some((source) => source.enabled)) {
    const switches = all.flatMap((source) =>
      source.env ? [`${source.env}=1 (${source.name})`] : [],
    );
    return (
      <p data-testid="search-off" className="text-sm text-muted-foreground">
        {switches.length
          ? `Search is off on ${engine.name}. Turn on a source in its configuration: ${switches.join(", ")}. AceStream search is unavailable in private mode.`
          : `${engine.name} has nothing to search. AceStream search is unavailable in private mode.`}
      </p>
    );
  }
  return (
    <SearchPanel
      key={engine.id}
      engine={engine}
      available={sources.data}
      onPick={onPick}
      startPending={startPending}
    />
  );
}

/**
 * Stream-name search on the selected engine. Start headless follows the start here; Watch in
 * browser opens the stream on the Now playing page.
 */
export function SearchPage() {
  const { engine } = useEngineScope();
  const { started, outcome, pending, start, abandon } = useHeadlessStart();
  const { play: playShared } = usePlayer();
  const navigate = useNavigate();
  // Fetch the shared player's chunk while the viewer searches, so Watch does not wait for it.
  useEffect(() => {
    void import("@/components/player/PlayerHost");
    // Watch lands on the Now playing page; with its chunk loaded the player docks there at once
    // instead of showing as the pop-up over this page first.
    void import("@/pages/WatchPage");
  }, []);

  const watch = (target: StreamTarget) => {
    abandon();
    playShared(
      {
        engine: target.engine,
        network: target.network ?? DEFAULT_NETWORK,
        selector: target.selector,
        title: target.title,
      },
      // Closing the player (from the pop-up on Play, or on the Now playing page, which then
      // goes to Play) hands focus to the Play page's stream input.
      { returnFocus: () => document.getElementById(PLAY_INPUT_ID) },
    );
    void navigate({ to: "/watch" });
  };

  const act = (target: StreamTarget, action: StreamAction) => {
    if (action === "watch") watch(target);
    else void start(target);
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader section={sectionFor("/search")} />
      {started ? (
        <StartPanel
          key={`${started.engine.id}/${started.network ?? DEFAULT_NETWORK}/${started.selector}`}
          engine={started.engine}
          network={started.network ?? DEFAULT_NETWORK}
          selector={started.selector}
          outcome={outcome}
          pending={pending}
          onPlay={() => watch(started)}
          onStartAgain={() => void start(started)}
        />
      ) : null}
      {engine ? <SearchSection engine={engine} startPending={pending} onPick={act} /> : null}
    </div>
  );
}
