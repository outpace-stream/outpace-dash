import { useLiveNetworks } from "@/features/ops/api";
import { TVBUS_NETWORK } from "@/lib/play/selector";

/**
 * Whether the engine is known to have TVBus off, for a stream on `network`. False for other
 * networks, and while the engine's answer is missing (loading, failed or left over from an
 * earlier page): not knowing is not the same as off. Asks the engine only when it matters.
 */
export function useTvbusOff(engineId: string | null, network: string | null): boolean {
  const asked = engineId !== null && network === TVBUS_NETWORK;
  const networks = useLiveNetworks(engineId ?? "", asked);
  return (
    asked &&
    networks.isSuccess &&
    networks.isFetchedAfterMount &&
    !networks.data.includes(TVBUS_NETWORK)
  );
}
