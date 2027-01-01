import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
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
  fireEvent.change(screen.getByLabelText("Group"), { target: { value: "=B" } });
  await waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url === `/e/home/lists/${id}/channels?group=B`)).toBe(
      true,
    ),
  );
  // Typing filters on its own, and the chosen group stays.
  fireEvent.change(screen.getByLabelText("Find channels"), { target: { value: "a " } });
  await waitFor(() =>
    expect(
      fetch.mock.calls.some(([url]) => url === `/e/home/lists/${id}/channels?q=a&group=B`),
    ).toBe(true),
  );
});

it("renames and removes a list in dialogs, and keeps a failed rename open", async () => {
  const id = "0123456789abcdef";
  let name: string | null = "Local";
  let fail = true;
  stubApi({
    engine: (method, url, body) => {
      if (url === `/e/home/lists/${id}`) {
        if (method === "DELETE") {
          name = null;
          return new Response(null, { status: 204 });
        }
        if (fail) return new Response(null, { status: 409 });
        name = JSON.parse(body ?? "{}").name;
        return Response.json({});
      }
      if (url === "/e/home/lists")
        return Response.json(
          name ? [{ id, name, channels: 0, unsupported: 0, remote: false, failed: false }] : [],
        );
      if (url.includes("/channels")) return Response.json([]);
    },
  });
  renderApp("/lists?engine=home");
  await screen.findByRole("option", { name: "Local (0)" });
  fireEvent.change(screen.getByLabelText("Channel list"), { target: { value: id } });

  fireEvent.click(screen.getByRole("button", { name: "Rename" }));
  const dialog = within(await screen.findByRole("dialog"));
  const input = dialog.getByLabelText("List name");
  expect(input).toHaveValue("Local");
  fireEvent.change(input, { target: { value: " Renamed " } });
  fireEvent.click(dialog.getByRole("button", { name: "Rename" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Another list is updating");
  expect(input).toHaveValue(" Renamed ");
  fail = false;
  await waitFor(() => expect(dialog.getByRole("button", { name: "Rename" })).toBeEnabled());
  fireEvent.click(dialog.getByRole("button", { name: "Rename" }));
  await screen.findByRole("option", { name: "Renamed (0)" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  const confirm = within(await screen.findByRole("alertdialog", { name: "Remove Renamed?" }));
  fireEvent.click(confirm.getByRole("button", { name: "Cancel" }));
  expect(name).toBe("Renamed");
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  fireEvent.click(await screen.findByRole("button", { name: "Remove list" }));
  await screen.findByText(/Add a list to browse/);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
