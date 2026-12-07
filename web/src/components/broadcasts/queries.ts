import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  createBroadcast,
  deleteBroadcast,
  fetchBroadcastPeers,
  fetchBroadcasts,
  fetchEngineInfo,
  fetchKeyName,
  registerBroadcast,
  replaceSource,
  type SourceConfig,
  setSource,
  stopSource,
} from "@/lib/broadcasts";

export const broadcastsKey = (engineId: string) => ["engine", engineId, "broadcasts"] as const;
/** Kept apart from other pages' `/engine` queries, which parse a different shape. */
export const broadcastInfoKey = (engineId: string) =>
  ["engine", engineId, "broadcast-info"] as const;

/**
 * One engine's broadcasts, refreshed every 5 seconds while the page is open. An engine with
 * broadcasting off or without the route is not polled again.
 */
export function useBroadcasts(engineId: string, enabled = true) {
  return useQuery({
    queryKey: broadcastsKey(engineId),
    queryFn: ({ signal }) => fetchBroadcasts(engineId, signal),
    refetchInterval: (query) =>
      query.state.data?.kind === "disabled" || query.state.data?.kind === "unsupported"
        ? false
        : 5_000,
    retry: false,
    enabled,
  });
}

/** Feature flags and listen addresses; startup-only on the engine, so read once a minute. */
export function useBroadcastEngineInfo(engineId: string, enabled = true) {
  return useQuery({
    queryKey: broadcastInfoKey(engineId),
    queryFn: ({ signal }) => fetchEngineInfo(engineId, signal),
    staleTime: 60_000,
    retry: false,
    enabled,
  });
}

export function useKeyName(engineId: string, name: string, enabled: boolean) {
  return useQuery({
    queryKey: ["engine", engineId, "broadcast-key-name", name],
    queryFn: () => fetchKeyName(engineId, name),
    retry: false,
    enabled,
  });
}

/**
 * The peers a broadcast is served to, polled every 2 seconds while its dialog is open. An engine
 * without the route, or a deleted broadcast, is not polled again.
 */
export function useBroadcastPeers(engineId: string, name: string) {
  return useQuery({
    queryKey: ["engine", engineId, "broadcast-peers", name],
    queryFn: ({ signal }) => fetchBroadcastPeers(engineId, name, signal),
    refetchInterval: (query) => (query.state.data?.kind === "ok" ? 2_000 : false),
    retry: false,
  });
}

/** Mutations on one engine's broadcasts; each refreshes the list when it settles. */
export function useBroadcastActions(engineId: string) {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: broadcastsKey(engineId) });
  return {
    create: useMutation({
      mutationFn: (name: string) => createBroadcast(engineId, name),
      onSettled: refresh,
    }),
    setSource: useMutation({
      mutationFn: (input: { name: string; config: SourceConfig; replace: boolean }) =>
        input.replace
          ? replaceSource(engineId, input.name, input.config)
          : setSource(engineId, input.name, input.config),
      onSettled: refresh,
    }),
    stopSource: useMutation({
      mutationFn: (name: string) => stopSource(engineId, name),
      onSettled: refresh,
    }),
    register: useMutation({
      mutationFn: (name: string) => registerBroadcast(engineId, name),
      onSettled: refresh,
    }),
    remove: useMutation({
      mutationFn: (name: string) => deleteBroadcast(engineId, name),
      onSettled: refresh,
    }),
  };
}
