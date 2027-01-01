import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp, stubApi } from "@/test/render";

/** Opens the selected list's menu and picks an action. */
async function pick(list: string, action: string) {
  fireEvent.keyDown(screen.getByRole("button", { name: `Manage ${list}` }), { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

async function openExport() {
  fireEvent.click(await screen.findByRole("button", { name: "Export M3U" }));
}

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
      if (url.endsWith("/groups")) return Response.json(["B"]);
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
  fireEvent.change(await screen.findByLabelText("Group"), { target: { value: "=B" } });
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

  await pick("Local", "Rename");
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

  await pick("Renamed", "Remove");
  const confirm = within(await screen.findByRole("alertdialog", { name: "Remove Renamed?" }));
  fireEvent.click(confirm.getByRole("button", { name: "Cancel" }));
  expect(name).toBe("Renamed");
  await pick("Renamed", "Remove");
  fireEvent.click(await screen.findByRole("button", { name: "Remove list" }));
  await screen.findByText(/Add a list to browse/);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

/** Two lists sharing one channel: the merged view only carries the first list's group for it. */
function stubTwoLists(
  extra: (method: string, url: string) => Response | undefined = () => undefined,
) {
  const first = "0123456789abcdef";
  const second = "fedcba9876543210";
  const fetch = stubApi({
    engine: (method, url) => {
      const answer = extra(method, url);
      if (answer) return answer;
      if (url === "/e/home/lists")
        return Response.json(
          [first, second].map((id) => ({
            id,
            name: id === first ? "First" : "Second",
            channels: 1,
            unsupported: 0,
            remote: false,
            failed: false,
          })),
        );
      if (url === `/e/home/lists/${first}/groups`) return Response.json(["News"]);
      if (url === `/e/home/lists/${second}/groups`) return Response.json(["Regional", ""]);
      if (url.includes("/channels"))
        return Response.json([
          {
            network: "ace",
            name: "A",
            group: "News",
            id: "0123456789abcdef0123456789abcdef01234567",
          },
        ]);
    },
  });
  const requested = (url: string) => fetch.mock.calls.some(([called]) => called === url);
  return { first, second, requested };
}

it("offers every list's groups in the merged view, and filters ungrouped channels", async () => {
  const { requested } = stubTwoLists();
  renderApp("/lists?engine=home");
  const group = await screen.findByLabelText("Group");
  const options = within(group).getAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual([
    "All groups",
    "News",
    "Regional",
    "Ungrouped",
  ]);
  fireEvent.change(group, { target: { value: "=" } });
  await waitFor(() => expect(requested("/e/home/channels?group=")).toBe(true));
});

it("exports what the search box shows, even before the filter applies", async () => {
  const { requested } = stubTwoLists((_, url) =>
    url.includes("playlist.m3u") ? new Response(null, { status: 500 }) : undefined,
  );
  renderApp("/lists?engine=home");
  fireEvent.change(await screen.findByLabelText("Find channels"), { target: { value: " abc " } });
  await openExport();
  const download = await screen.findByRole("button", { name: "Download M3U" });
  fireEvent.click(download);
  expect(
    requested(
      `/e/home/playlist.m3u?q=abc&base_url=${encodeURIComponent("http://192.168.1.10:6878")}`,
    ),
  ).toBe(true);
  expect(await screen.findByRole("alert")).toHaveTextContent("HTTP 500");
});

it("drops a pending search when the list changes", async () => {
  const { first, requested } = stubTwoLists();
  renderApp("/lists?engine=home");
  await screen.findByRole("option", { name: "First (1)" });
  fireEvent.change(screen.getByLabelText("Find channels"), { target: { value: "abc" } });
  fireEvent.change(screen.getByLabelText("Channel list"), { target: { value: first } });
  await waitFor(() => expect(requested(`/e/home/lists/${first}/channels`)).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 350));
  expect(requested(`/e/home/lists/${first}/channels?q=abc`)).toBe(false);
  expect(screen.getByLabelText("Find channels")).toHaveValue("");
});

it("says so on the page when the list was already removed elsewhere", async () => {
  const id = "0123456789abcdef";
  let gone = false;
  stubTwoLists((method, url) => {
    if (method === "DELETE") {
      gone = true;
      return new Response(null, { status: 404 });
    }
    if (gone && url === "/e/home/lists") return Response.json([]);
  });
  renderApp("/lists?engine=home");
  await screen.findByRole("option", { name: "First (1)" });
  fireEvent.change(screen.getByLabelText("Channel list"), { target: { value: id } });
  await pick("First", "Remove");
  fireEvent.click(await screen.findByRole("button", { name: "Remove list" }));
  await screen.findByText(/Add a list to browse/);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(screen.getByRole("alert")).toHaveTextContent("no longer on the engine");
});

it("copies the M3U URL on plain HTTP, where the Clipboard API is missing", async () => {
  stubTwoLists();
  vi.stubGlobal("isSecureContext", false);
  let copied = "";
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    value: () => {
      copied = document.querySelector<HTMLTextAreaElement>("textarea[readonly]")?.value ?? "";
      return true;
    },
  });
  try {
    renderApp("/lists?engine=home");
    await openExport();
    fireEvent.click(await screen.findByRole("button", { name: "Copy M3U URL" }));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(copied).toBe(
      `http://192.168.1.10:6878/playlist.m3u?base_url=${encodeURIComponent("http://192.168.1.10:6878")}`,
    );
    expect(screen.queryByRole("alert")).toBeNull();
  } finally {
    Reflect.deleteProperty(document, "execCommand");
  }
});

it("keeps a refused import open with its error", async () => {
  stubTwoLists((method, url) =>
    method === "POST" && url === "/e/home/lists" ? new Response(null, { status: 409 }) : undefined,
  );
  renderApp("/lists?engine=home");
  await screen.findByRole("option", { name: "First (1)" });
  fireEvent.click(screen.getByRole("button", { name: "Add list" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Add list" }));
  fireEvent.change(dialog.getByLabelText("List name"), { target: { value: "Third" } });
  fireEvent.change(dialog.getByLabelText("Subscription URL"), {
    target: { value: "https://example.org/a" },
  });
  fireEvent.click(dialog.getByRole("button", { name: "Import" }));
  expect(await dialog.findByRole("alert")).toHaveTextContent("Another list is updating");
  expect(dialog.getByLabelText("List name")).toHaveValue("Third");
});

it("switches lists from the side list", async () => {
  const { second, requested } = stubTwoLists();
  renderApp("/lists?engine=home");
  const side = within(await screen.findByRole("navigation", { name: "Lists" }));
  fireEvent.click(side.getByRole("button", { name: /^Second/ }));
  await waitFor(() => expect(requested(`/e/home/lists/${second}/channels`)).toBe(true));
  expect(screen.getByRole("heading", { level: 2, name: "Second" })).toBeInTheDocument();
});

it("marks a list whose refresh failed in the side list", async () => {
  const list = { channels: 1, unsupported: 0, remote: true };
  stubTwoLists((_, url) =>
    url === "/e/home/lists"
      ? Response.json([
          { ...list, id: "0123456789abcdef", name: "Good", failed: false },
          { ...list, id: "fedcba9876543210", name: "Broken", failed: true },
        ])
      : undefined,
  );
  renderApp("/lists?engine=home");
  const side = within(await screen.findByRole("navigation", { name: "Lists" }));
  expect(side.getByRole("button", { name: /^Broken/ })).toHaveTextContent("Refresh failed");
  expect(side.getByRole("button", { name: /^Good/ })).not.toHaveTextContent("Refresh failed");
});
