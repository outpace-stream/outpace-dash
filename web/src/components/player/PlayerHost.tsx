import { OpenStreamDialog } from "@/components/player/OpenStreamDialog";
import { usePlayer } from "@/components/player/PlayerProvider";
import { PlayerWindow } from "@/components/player/PlayerWindow";

/** Every open player, and the question of where another stream opens. */
export default function PlayerHost() {
  const { state } = usePlayer();
  return (
    <>
      {/* One layer for the pop-ups, so their order among themselves never lifts one over the
          page's dialogs. The list keeps its order: moving a window's DOM would pause its video. */}
      <div className="fixed top-0 left-0 z-40">
        {state.players.map((player) => (
          <PlayerWindow key={player.id} player={player} order={state.stack.indexOf(player.id)} />
        ))}
      </div>
      <OpenStreamDialog />
    </>
  );
}
