import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type HistoryRemoval,
  useHistory,
  usePendingRemovals,
  useRemoveHistory,
  withoutPending,
} from "@/lib/play-history";

const row = (id: string, lastPlayed: number) => ({
  engine: "home",
  network: "ace",
  id,
  name: null,
  last_played: lastPlayed,
  plays: 1,
});

/** A fake server: GET lists `rows`; DELETE answers through `answer`, held until it resolves. */
function fakeServer(answer: (id: string) => Promise<Response>) {
  const state = { rows: [row("ih:a", 3), row("ih:b", 2), row("ih:c", 1)], gets: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (init?.method === "DELETE") {
        const id = new URL(input, "http://test.invalid").searchParams.get("id") ?? "";
        return answer(id);
      }
      state.gets += 1;
      return Response.json({ entries: state.rows });
    }),
  );
  return state;
}

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = renderHook(
    () => {
      const history = useHistory();
      const pending = usePendingRemovals();
      const remove = useRemoveHistory();
      const visible = history.data ? withoutPending(history.data, pending) : undefined;
      return { visible: visible?.map((entry) => entry.id), remove };
    },
    { wrapper },
  );
  return { client, ...view };
}

const removal = (id: string): HistoryRemoval => ({
  engine: "home",
  target: { network: "ace", id },
});

describe("useRemoveHistory with overlapping removals", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a pending row hidden through a refetch, and a refusal restores only that row", async () => {
    let refuseA: (() => void) | undefined;
    const server = fakeServer((id) => {
      if (id === "ih:a") {
        return new Promise((resolve) => {
          refuseA = () => resolve(Response.json({ message: "disk I/O error" }, { status: 500 }));
        });
      }
      server.rows = server.rows.filter((item) => item.id !== id);
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    const { client, result } = renderList();
    await waitFor(() => expect(result.current.visible).toEqual(["ih:a", "ih:b", "ih:c"]));

    let failedA: Promise<unknown> | undefined;
    act(() => {
      failedA = result.current.remove.mutateAsync(removal("ih:a")).catch((error) => error);
    });
    await waitFor(() => expect(result.current.visible).toEqual(["ih:b", "ih:c"]));
    await act(() => result.current.remove.mutateAsync(removal("ih:b")));
    await waitFor(() => expect(result.current.visible).toEqual(["ih:c"]));

    // An interval refetch while A is still pending: the server still lists A.
    const gets = server.gets;
    await act(() => client.refetchQueries({ queryKey: ["play-history"], exact: true }));
    expect(server.gets).toBe(gets + 1);
    await waitFor(() =>
      expect(client.getQueryData<{ id: string }[]>(["play-history"])?.map((e) => e.id)).toEqual([
        "ih:a",
        "ih:c",
      ]),
    );
    expect(result.current.visible).toEqual(["ih:c"]);

    // The server refuses A: A comes back, B (removed by a removal that succeeded) does not.
    await act(async () => {
      refuseA?.();
      await failedA;
    });
    await waitFor(() => expect(result.current.visible).toEqual(["ih:a", "ih:c"]));
  });

  it("refetches at once when the server had no such entry, even with another removal pending", async () => {
    const server = fakeServer((id) =>
      id === "ih:a"
        ? new Promise<Response>(() => {})
        : Promise.resolve(new Response(null, { status: 404 })),
    );
    const { result } = renderList();
    await waitFor(() => expect(result.current.visible).toHaveLength(3));
    const gets = server.gets;
    act(() => {
      void result.current.remove.mutateAsync(removal("ih:a"));
    });
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.remove.mutateAsync(removal("ih:b"));
    });
    expect(outcome).toBe("missing");
    await waitFor(() => expect(server.gets).toBeGreaterThan(gets));
  });
});
