import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp, stubApi } from "@/test/render";

beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("explains an unavailable engine API without requiring public search", async () => {
  stubApi({
    engine: (_, url) => (url.endsWith("/lists") ? new Response(null, { status: 404 }) : undefined),
  });
  renderApp("/lists?engine=home");
  expect(await screen.findByRole("alert")).toHaveTextContent("lists.enabled");
});

it("adds a subscription and scopes filtered results to that list", async () => {
  const id = "0123456789abcdef";
  let saved = false;
  const fetch = stubApi({
    engine: (method, url, body) => {
      if (url === "/e/home/lists") {
        const item = {
          id,
          name: "Local",
          channels: 1,
          unsupported: 0,
          remote: true,
          failed: false,
        };
        if (method === "POST") {
          saved = JSON.parse(body ?? "{}").url === "https://example.org/a";
          return Response.json(item);
        }
        return Response.json(saved ? [item] : []);
      }
      if (url.includes("/channels"))
        return Response.json([
          { network: "ace", name: "A", group: "B", id: "0123456789abcdef0123456789abcdef01234567" },
        ]);
    },
  });
  renderApp("/lists?engine=home");
  await screen.findByText(/Add a list to browse/);
  fireEvent.click(screen.getByText("Add list"));
  fireEvent.change(screen.getByLabelText("List name"), { target: { value: "Local" } });
  fireEvent.change(screen.getByLabelText("Subscription URL"), {
    target: { value: "https://example.org/a" },
  });
  fireEvent.click(screen.getByText("Import"));
  expect(await screen.findByRole("button", { name: "Watch" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Group"), { target: { value: "B" } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === `/e/home/lists/${id}/channels?group=B`)).toBe(
      true,
    ),
  );
});
