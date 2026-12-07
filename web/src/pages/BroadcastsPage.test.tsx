import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetMockBroadcasts } from "@/mock/broadcasts";
import { renderApp, stubApi } from "@/test/render";

const PLACEHOLDER = "0123456789abcdef0123456789abcdef01234567";

/** jsdom applies no media queries, so the table and the cards both render; use the table. */
async function table() {
  return within(await screen.findByRole("table", { name: "Broadcasts" }));
}

function row(name: string) {
  const element = document.querySelector(`tr[data-broadcast="${name}"]`);
  if (!element) throw new Error(`no row for ${name}`);
  return within(element as HTMLElement);
}

async function openAction(name: string, action: string) {
  const trigger = row(name).getByRole("button", { name: `Actions for ${name}` });
  fireEvent.keyDown(trigger, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: action }));
}

describe("Broadcasts page", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetMockBroadcasts();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("lists broadcasts with state, ingest, source and catalog", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    const list = await table();
    expect(list.getAllByRole("row")).toHaveLength(5);
    const channel = row("my-channel");
    for (const text of ["Ingesting", "Pull", "Source streaming", "Registered"]) {
      expect(channel.getByText(text)).toBeInTheDocument();
    }
    expect(
      channel.getByRole("button", { name: "Copy content id of my-channel" }),
    ).toBeInTheDocument();
    expect(
      row("backup-feed").getByText(/4 attempts, last error upstream_eof, retry in 1 s/),
    ).toBeInTheDocument();
    expect(row("studio.test_2").getByText("Idle")).toBeInTheDocument();
    expect(row("synthetic-origin").getByText("Catalog pending")).toBeInTheDocument();
  });

  it("shows full content ids, traffic and uptime, with Delete inline on desktop", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    const channel = row("my-channel");
    expect(channel.getAllByText(PLACEHOLDER)).toHaveLength(2);
    expect(channel.getByText(`key:${"0123456789abcdef".repeat(4)}/my-channel`)).toBeInTheDocument();
    const traffic = channel.getByTestId("broadcast-traffic");
    expect(traffic).toHaveTextContent("Ingest765 KB/s1.8 GB");
    expect(traffic).toHaveTextContent("Upload810 KB/s224 MB");
    expect(channel.getByText("2h 34m")).toBeInTheDocument();
    // Idle: no uptime; first read of a new producer: rates unknown, totals known.
    expect(row("studio.test_2").queryByText(/^Up /)).toBeNull();
    expect(row("synthetic-origin").getByTestId("broadcast-traffic")).toHaveTextContent(
      "Ingest–52.4 MB",
    );
    expect(channel.getByRole("button", { name: "Delete my-channel" })).toBeInTheDocument();
    fireEvent.keyDown(channel.getByRole("button", { name: "Actions for my-channel" }), {
      key: "Enter",
    });
    expect(await screen.findByRole("menuitem", { name: "Peers" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
  });

  it("hides the page content when broadcasting is off", async () => {
    stubApi();
    renderApp("/broadcasts?engine=nas");
    expect(await screen.findByTestId("broadcasts-disabled")).toHaveTextContent(
      "Broadcasting is turned off",
    );
    expect(screen.queryByRole("button", { name: /New broadcast/ })).toBeNull();
  });

  it("explains an engine without the list route", async () => {
    stubApi({
      engine: (_method, url) =>
        url.endsWith("/broadcasts") || url.endsWith("/engine")
          ? new Response("", { status: 404 })
          : undefined,
    });
    renderApp("/broadcasts?engine=home");
    expect(await screen.findByTestId("broadcasts-unsupported")).toBeInTheDocument();
  });

  it("shows only the selected engine's broadcasts", async () => {
    stubApi();
    renderApp("/broadcasts?engine=nas");
    expect(await screen.findByTestId("broadcasts-disabled")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 2, name: /Home server$/ })).toBeNull();
    expect(screen.queryByTestId("broadcasts-unreachable")).toBeNull();
  });

  it("validates the name and creates a broadcast, then shows its ingest URLs", async () => {
    const fetchMock = stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    fireEvent.click(screen.getByRole("button", { name: /New broadcast/ }));
    const dialog = await screen.findByRole("dialog", { name: "New broadcast" });
    const name = within(dialog).getByLabelText("Name");
    fireEvent.change(name, { target: { value: "bad name" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await within(dialog).findByText(/ASCII letters/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);

    fireEvent.change(name, { target: { value: "fresh-one" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    const ingest = await screen.findByRole("dialog", { name: "Ingest URLs: fresh-one" });
    expect(within(ingest).getByText("rtmp://192.168.1.10:1935/live/fresh-one")).toBeInTheDocument();
    expect(within(ingest).getByText("rtmp://192.168.1.10:1935/live")).toBeInTheDocument();
    expect(
      within(ingest).getByText(
        "srt://192.168.1.10:9000?mode=caller&streamid=fresh-one&passphrase=<passphrase>&pkt_size=1316",
      ),
    ).toBeInTheDocument();
    expect(
      within(ingest).getByText("curl -T - http://192.168.1.10:6878/broadcast/fresh-one"),
    ).toBeInTheDocument();
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(put?.[0]).toBe("/e/home/broadcast/fresh-one");
    fireEvent.click(within(ingest).getAllByRole("button", { name: "Close" })[0] as HTMLElement);
    await waitFor(() => expect(row("fresh-one").getByText("Idle")).toBeInTheDocument());
  });

  it("opens the ingest URLs for an existing name without a PUT", async () => {
    const fetchMock = stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    fireEvent.click(screen.getByRole("button", { name: /New broadcast/ }));
    const dialog = await screen.findByRole("dialog", { name: "New broadcast" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "my-channel" } });
    expect(within(dialog).queryByText(/Creating starts announcing/)).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Show ingest URLs" }));
    await screen.findByRole("dialog", { name: "Ingest URLs: my-channel" });
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });

  it("warns that creating announces, and about engine-wide catalog registration", async () => {
    stubApi({
      engine: (_method, url) =>
        url === "/e/home/engine"
          ? Response.json({
              features: { broadcasts: true, broadcast_catalog_register: true },
              config: { listen: { rtmp: "127.0.0.1:1935" } },
            })
          : undefined,
    });
    renderApp("/broadcasts?engine=home");
    await table();
    fireEvent.click(screen.getByRole("button", { name: /New broadcast/ }));
    const dialog = await screen.findByRole("dialog", { name: "New broadcast" });
    expect(
      within(dialog).getByText(/Creating starts announcing the broadcast publicly/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/registers every broadcast in the AceStream catalog/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/register: true/)).toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Create and register permanently" }),
    ).toBeInTheDocument();
    const name = within(dialog).getByLabelText("Name");
    expect(name).toHaveAccessibleDescription(/1 to 64 letters/);
  });

  it("creates a broadcast with a pull source", async () => {
    const fetchMock = stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    fireEvent.click(screen.getByRole("button", { name: /New broadcast/ }));
    const dialog = await screen.findByRole("dialog", { name: "New broadcast" });
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "pulled" } });
    fireEvent.click(within(dialog).getByLabelText("Attach an HTTP pull source"));
    fireEvent.change(within(dialog).getByLabelText("Source URL"), {
      target: { value: "https://source.example.com/live.ts" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await screen.findByRole("dialog", { name: "Ingest URLs: pulled" });
    const put = fetchMock.mock.calls.find(([url]) => url === "/e/home/broadcast/pulled/source");
    expect(put?.[1]?.body).toBe(JSON.stringify({ url: "https://source.example.com/live.ts" }));
  });

  it("sets a pull source and shows the engine's refusal", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    await openAction("studio.test_2", "Set pull source");
    const dialog = await screen.findByRole("dialog", { name: /Set pull source: studio.test_2/ });
    fireEvent.change(within(dialog).getByLabelText("Source URL"), {
      target: { value: "http://192.168.1.50/live.ts" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Attach source" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "OUTPACE_ALLOW_NON_GLOBAL_BROADCAST_SOURCE",
    );
    fireEvent.change(within(dialog).getByLabelText("Source URL"), {
      target: { value: "https://source.example.com/live.ts" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Attach source" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(row("studio.test_2").getByText("Source connecting")).toBeInTheDocument(),
    );
  });

  it("replaces a source, detaching the old one on a conflict", async () => {
    const fetchMock = stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    await openAction("backup-feed", "Replace pull source");
    const dialog = await screen.findByRole("dialog", { name: /Replace pull source/ });
    fireEvent.change(within(dialog).getByLabelText("Source URL"), {
      target: { value: "https://source.example.com/other.ts" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace source" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const methods = fetchMock.mock.calls
      .filter(([url]) => url === "/e/home/broadcast/backup-feed/source")
      .map(([, init]) => init?.method);
    expect(methods).toEqual(["PUT", "DELETE", "PUT"]);
  });

  it("switches to Set when the old source stopped but the new one failed", async () => {
    stubApi({
      engine: (method, url, body) =>
        method === "PUT" && url.endsWith("/backup-feed/source") && body?.includes("blocked")
          ? Response.json({ error: { code: "source_conflict" } }, { status: 409 })
          : undefined,
    });
    renderApp("/broadcasts?engine=home");
    await table();
    await openAction("backup-feed", "Replace pull source");
    const dialog = await screen.findByRole("dialog", { name: /Replace pull source/ });
    // Every attach of this URL conflicts, so the second one fails after the old source stopped.
    fireEvent.change(within(dialog).getByLabelText("Source URL"), {
      target: { value: "http://192.168.1.50/blocked.ts" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Replace source" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The old source was stopped; the new one wasn't attached",
    );
    expect(
      screen.getByRole("dialog", { name: /Set pull source: backup-feed/ }),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Attach source" })).toBeInTheDocument();
  });

  it("stops a source after confirmation", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    await openAction("backup-feed", "Stop pull source");
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Stop source" }));
    await waitFor(() => expect(row("backup-feed").getByText("Idle")).toBeInTheDocument());
  });

  it("warns before registering and reports a pending registration", async () => {
    const fetchMock = stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    await openAction("studio.test_2", "Register in catalog");
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("This can't be undone.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Register permanently" }));
    expect(await within(dialog).findByText(/Registration saved/)).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) =>
          url === "/e/home/broadcast/studio.test_2/register" && init?.method === "POST",
      ),
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() =>
      expect(row("studio.test_2").getByText("Catalog pending")).toBeInTheDocument(),
    );
  });

  it("explains registration in private peer mode", async () => {
    stubApi({
      engine: (method, url) =>
        method === "POST" && url.endsWith("/register")
          ? Response.json({ error: { code: "catalog_disabled_in_private_mode" } }, { status: 422 })
          : undefined,
    });
    renderApp("/broadcasts?engine=home");
    await table();
    await openAction("studio.test_2", "Register in catalog");
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Register permanently" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("private peer mode");
  });

  it("shows the key name and its publishing state", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    expect(row("studio.test_2").queryByText("Key name")).toBeNull();
    await openAction("my-channel", "Key name");
    const dialog = await screen.findByRole("dialog", { name: "Key name: my-channel" });
    expect(
      await within(dialog).findByText(`key:${"0123456789abcdef".repeat(4)}/my-channel`),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("8 DHT nodes")).toBeInTheDocument();
  });

  it("shows served peer counts and opens a broadcast's peers", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    expect(row("studio.test_2").getByRole("button", { name: /^0 peers on/ })).toBeInTheDocument();
    fireEvent.click(
      row("my-channel").getByRole("button", { name: "3 peers on my-channel. Show peers" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Peers: my-channel" });
    const peers = within(await within(dialog).findByRole("table", { name: "Served peers" }));
    const rows = peers.getAllByRole("row").slice(1);
    // Busiest upload first; the unmeasured, hidden peer last.
    expect(rows[0]).toHaveTextContent("203.0.113.24");
    expect(rows[1]).toHaveTextContent("198.51.100.7");
    expect(rows[2]).toHaveTextContent("hidden");
    expect(within(dialog).getByText(/Hidden addresses are IPv6 peers/)).toBeInTheDocument();
    fireEvent.click(peers.getByRole("button", { name: "Connected" }));
    expect(peers.getAllByRole("row")[1]).toHaveTextContent("203.0.113.24");
    fireEvent.click(peers.getByRole("button", { name: "Connected" }));
    expect(peers.getAllByRole("row")[1]).toHaveTextContent("hidden");
  });

  it("flags served peers by country, with the DB-IP credit", async () => {
    const fetchMock = stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    fireEvent.click(
      row("my-channel").getByRole("button", { name: "3 peers on my-channel. Show peers" }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Peers: my-channel" }));
    const peers = within(await dialog.findByRole("table", { name: "Served peers" }));
    const rows = peers.getAllByRole("row").slice(1);
    expect(
      await within(rows[0] as HTMLElement).findByRole("img", { name: "Germany" }),
    ).toHaveAttribute("data-country", "DE");
    expect(
      within(rows[1] as HTMLElement).getByRole("img", { name: "Netherlands" }),
    ).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).queryByRole("img")).toBeNull();
    expect(dialog.getAllByRole("link", { name: "IP Geolocation by DB-IP" })[0]).toHaveAttribute(
      "href",
      "https://db-ip.com",
    );
    // One lookup for both addresses; the 2-second peer polls do not repeat it.
    const lookups = () =>
      fetchMock.mock.calls.filter(([input]) => String(input).startsWith("/api/geoip"));
    expect(lookups()).toHaveLength(1);
    expect(decodeURIComponent(String(lookups()[0]?.[0]))).toBe(
      "/api/geoip?ip=198.51.100.7,203.0.113.24",
    );
  });

  it("shows no flags or credit without a country database", async () => {
    stubApi({
      geoip: () => Response.json({ error: "geoip_unavailable" }, { status: 503 }),
    });
    renderApp("/broadcasts?engine=home");
    await table();
    fireEvent.click(
      row("my-channel").getByRole("button", { name: "3 peers on my-channel. Show peers" }),
    );
    const dialog = within(await screen.findByRole("dialog", { name: "Peers: my-channel" }));
    await dialog.findByRole("table", { name: "Served peers" });
    await waitFor(() => expect(dialog.getAllByText("203.0.113.24").length).toBeGreaterThan(0));
    expect(dialog.queryByRole("img", { name: "Germany" })).toBeNull();
    expect(dialog.queryByRole("link", { name: "IP Geolocation by DB-IP" })).toBeNull();
  });

  it("shows no peers, and explains an engine without the peers route", async () => {
    stubApi({
      engine: (_method, url) =>
        url.endsWith("/my-channel/peers") ? new Response("", { status: 404 }) : undefined,
    });
    renderApp("/broadcasts?engine=home");
    await table();
    await openAction("studio.test_2", "Peers");
    expect(await screen.findByTestId("broadcast-peers-empty")).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await openAction("my-channel", "Peers");
    expect(await screen.findByTestId("broadcast-peers-unsupported")).toBeInTheDocument();
  });

  it("shows a dash for an engine that doesn't count served peers", async () => {
    stubApi({
      engine: (_method, url) =>
        url.endsWith("/broadcasts")
          ? Response.json({ broadcasts: [{ name: "old-engine", content_id: PLACEHOLDER }] })
          : undefined,
    });
    renderApp("/broadcasts?engine=home");
    await table();
    expect(
      row("old-engine").getByTitle("This engine doesn't report served peers"),
    ).toHaveTextContent("–");
  });

  it("sorts the table by its headers and remembers the choice", async () => {
    stubApi();
    const { unmount } = renderApp("/broadcasts?engine=home");
    const list = await table();
    const order = () =>
      [...document.querySelectorAll("tr[data-broadcast]")].map((row) =>
        row.getAttribute("data-broadcast"),
      );
    expect(order()).toEqual(["backup-feed", "my-channel", "studio.test_2", "synthetic-origin"]);
    expect(list.getByRole("columnheader", { name: /Name/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );

    fireEvent.click(list.getByRole("button", { name: "Peers" }));
    expect(list.getByRole("columnheader", { name: /Peers/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    expect(order()[0]).toBe("my-channel");

    fireEvent.click(list.getByRole("button", { name: "Status" }));
    expect(order()).toEqual(["backup-feed", "my-channel", "synthetic-origin", "studio.test_2"]);
    fireEvent.click(list.getByRole("button", { name: "Status" }));
    expect(order()[0]).toBe("studio.test_2");

    unmount();
    renderApp("/broadcasts?engine=home");
    await table();
    expect(order()[0]).toBe("studio.test_2");
  });

  it("sorts the phone cards with the picker", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    const cards = within(await screen.findByRole("list", { name: "Broadcasts" }));
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "peers:desc" } });
    expect(cards.getAllByRole("listitem")[0]).toHaveAttribute("data-broadcast", "my-channel");
    // The table follows the same choice.
    expect(document.querySelector("tr[data-broadcast]")).toHaveAttribute(
      "data-broadcast",
      "my-channel",
    );
  });

  it("sorts a broadcast's peer cards with the picker", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    await openAction("my-channel", "Peers");
    const dialog = within(await screen.findByRole("dialog", { name: "Peers: my-channel" }));
    const cards = within(await dialog.findByRole("list", { name: "Served peers" }));
    expect(cards.getAllByRole("listitem")[0]).toHaveTextContent("203.0.113.24");
    fireEvent.change(dialog.getByLabelText("Sort by"), { target: { value: "connected:asc" } });
    expect(cards.getAllByRole("listitem")[0]).toHaveTextContent("hidden");
  });

  it("deletes only after the name is typed", async () => {
    stubApi();
    renderApp("/broadcasts?engine=home");
    await table();
    fireEvent.click(
      row("synthetic-origin").getByRole("button", { name: "Delete synthetic-origin" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Delete permanently" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Type synthetic-origin to confirm"), {
      target: { value: "synthetic-origin" },
    });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(document.querySelector('tr[data-broadcast="synthetic-origin"]')).toBeNull(),
    );
    expect(document.body.textContent).not.toContain(`${PLACEHOLDER}x`);
  });

  it("keeps a failed delete open with Retry", async () => {
    let failures = 1;
    stubApi({
      engine: (method, url) => {
        if (method !== "DELETE" || !url.endsWith("/broadcast/synthetic-origin")) return undefined;
        if (failures-- <= 0) return undefined;
        return Response.json({ error: { code: "broadcast_cleanup_timeout" } }, { status: 503 });
      },
    });
    renderApp("/broadcasts?engine=home");
    await table();
    // Phone cards keep Delete in the actions menu.
    const card = within(
      document.querySelector('li[data-broadcast="synthetic-origin"]') as HTMLElement,
    );
    fireEvent.keyDown(card.getByRole("button", { name: "Actions for synthetic-origin" }), {
      key: "Enter",
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.change(within(dialog).getByLabelText("Type synthetic-origin to confirm"), {
      target: { value: "synthetic-origin" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete permanently" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("timed out");
    fireEvent.click(within(dialog).getByRole("button", { name: "Retry delete" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});
