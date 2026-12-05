import { useQuery } from "@tanstack/react-query";

export interface Health {
  status: string;
  version: string;
}

export async function fetchHealth(signal?: AbortSignal): Promise<Health> {
  const response = await fetch("/healthz", { signal, headers: { Accept: "application/json" } });
  if (!response.ok) {
    throw new Error(`healthz returned ${response.status}`);
  }
  return (await response.json()) as Health;
}

/** Reachability of the dashboard's own server, refreshed every 10 seconds. */
export function useHealth() {
  return useQuery({
    queryKey: ["healthz"],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 10_000,
    retry: false,
  });
}
