import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockAnswer } from "@/mock/answer";
import { mockProperties, resetMockProperties } from "@/mock/properties";
import { renderApp, stubApi } from "@/test/render";

import { pendingExplanation } from "./EditPanels";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetMockProperties();
});

const row = (path: string) => document.querySelector(`[data-property="${path}"]`) as HTMLElement;

/** The bodies of every `PATCH /properties` the page sent. */
function patches(fetchMock: ReturnType<typeof stubApi>): unknown[] {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === "PATCH")
    .map(([, init]) => JSON.parse(String(init?.body)));
}

async function edit(path: string) {
  fireEvent.click(await screen.findByRole("button", { name: `Edit ${path}` }));
  return screen.getByLabelText(`New value for ${path}`);
}

async function apply() {
  const bar = screen.getByTestId("review-bar");
  fireEvent.click(within(bar).getByRole("button", { name: "Apply" }));
}

describe("Settings editor", () => {
  it("batches changes and applies them with one PATCH guarded by the revision", async () => {
    const fetchMock = stubApi();
    renderApp("/settings?engine=home");
    const sessions = await edit("engine.max_sessions");
    expect(sessions).toHaveValue("8");
    fireEvent.change(sessions, { target: { value: "4" } });
    fireEvent.click(await screen.findByRole("button", { name: "Edit cast.enabled" }));
    fireEvent.click(screen.getByRole("switch", { name: "New value for cast.enabled" }));

    const bar = screen.getByTestId("review-bar");
    expect(bar).toHaveTextContent("2 changes");
    // The PATCH carries the Content-Type the engine requires.
    await apply();
    await screen.findByTestId("apply-result");
    expect(patches(fetchMock)).toEqual([
      { set: { "engine.max_sessions": 4, "cast.enabled": false }, if_revision: 3 },
    ]);
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(call?.[0]).toBe("/e/home/properties");
    expect(new Headers(call?.[1]?.headers).get("Content-Type")).toBe("application/json");

    expect(screen.getByTestId("apply-result")).toHaveTextContent(
      "Changes applied (revision 4).Applied now, running: engine.max_sessions, cast.enabled.",
    );
    expect(screen.queryByTestId("review-bar")).toBeNull();
    await waitFor(() =>
      expect(row("engine.max_sessions").querySelector("[data-source]")).toHaveTextContent(
        "From API",
      ),
    );
    expect(row("engine.max_sessions")).toHaveTextContent("4");
    expect(screen.getByTestId("settings-snapshot")).toHaveTextContent("Revision 4");
  });

  it("discards a batch", async () => {
    const fetchMock = stubApi();
    renderApp("/settings?engine=home");
    fireEvent.change(await edit("engine.max_sessions"), { target: { value: "4" } });
    fireEvent.click(
      within(screen.getByTestId("review-bar")).getByRole("button", { name: "Discard" }),
    );
    expect(screen.queryByTestId("review-bar")).toBeNull();
    expect(screen.queryByLabelText("New value for engine.max_sessions")).toBeNull();
    expect(patches(fetchMock)).toEqual([]);
  });

  it("marks changes that wait for a restart as pending and explains them", async () => {
    stubApi();
    renderApp("/settings?engine=home");
    fireEvent.change(await edit("http.bind"), { target: { value: "0.0.0.0:7000" } });
    await apply();
    const result = await screen.findByTestId("apply-result");
    expect(result).toHaveTextContent("Changes kept, none running yet (revision 4).");
    expect(result).toHaveTextContent("Needs restart, kept as pending: http.bind.");
    await waitFor(() =>
      expect(row("http.bind").querySelector("[data-pending]")).toHaveTextContent("pending"),
    );
    // The seeded store.seed.ttl_secs is pending too.
    expect(screen.getByTestId("pending-notice")).toHaveTextContent("2 changes are kept");
    expect(screen.getByTestId("pending-notice")).toHaveTextContent(
      "A restart drops values set through the API unless they are saved to the config file",
    );

    fireEvent.click(screen.getByRole("button", { name: "http.bind" }));
    expect(row("http.bind")).toHaveTextContent("kept, runs after an engine restart");
    // The engine still runs the image default until the restart.
    expect(row("http.bind")).toHaveTextContent("Running0.0.0.0:6878");
  });

  it("lists a held change apart from the ones that need a restart", async () => {
    stubApi({
      engine: (method, url) =>
        method === "PATCH" && url === "/e/home/properties"
          ? Response.json({
              revision: 4,
              applied: [],
              pending: [
                { path: "http.bind", needs: "restart", apply: "reload", unit: "http" },
                {
                  path: "cast.enabled",
                  needs: "restart",
                  apply: "live",
                  effect: "now",
                  blocked_by: ["http.bind"],
                },
              ],
              unchanged: [],
            })
          : undefined,
    });
    renderApp("/settings?engine=home");
    fireEvent.change(await edit("http.bind"), { target: { value: "0.0.0.0:7000" } });
    await apply();
    const result = await screen.findByTestId("apply-result");
    expect(result).toHaveTextContent("Changes kept, none running yet (revision 4).");
    expect(result).toHaveTextContent("Needs restart, kept as pending: http.bind.");
    expect(result).not.toHaveTextContent("pending: http.bind, cast.enabled");
    expect(result).toHaveTextContent(
      "Held, pending: cast.enabled waits for http.bind, so it applies at the next restart.",
    );
  });

  it("validates on the client and blocks Apply", async () => {
    const fetchMock = stubApi();
    renderApp("/settings?engine=home");
    fireEvent.change(await edit("engine.max_sessions"), { target: { value: "lots" } });
    expect(within(row("engine.max_sessions")).getByRole("alert")).toHaveTextContent(
      "Enter a whole number",
    );
    expect(
      within(screen.getByTestId("review-bar")).getByRole("button", { name: "Apply" }),
    ).toBeDisabled();
    expect(patches(fetchMock)).toEqual([]);
  });

  it("shows the engine's per-property errors inline and in the bar", async () => {
    stubApi();
    renderApp("/settings?engine=home");
    fireEvent.change(await edit("http.bind"), { target: { value: "nowhere" } });
    await apply();
    await screen.findByTestId("apply-invalid");
    expect(within(row("http.bind")).getByRole("alert")).toHaveTextContent("Expected host:port");
    expect(screen.getByTestId("review-bar")).toHaveTextContent("http.bind: Expected host:port");
    // Nothing was applied: the draft is still there.
    expect(screen.getByLabelText("New value for http.bind")).toHaveValue("nowhere");
    // Fixing the value retires the engine's error about it.
    fireEvent.change(screen.getByLabelText("New value for http.bind"), {
      target: { value: "0.0.0.0:7000" },
    });
    expect(within(row("http.bind")).queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("apply-invalid")).toBeNull();
  });

  it("refetches on a revision conflict, shows what changed and retries with the new revision", async () => {
    let revision = 3;
    const fetchMock = stubApi({
      engine: (method, url, body) => {
        if (method === "GET" && url.startsWith("/e/home/properties")) {
          const answer = mockProperties();
          if (revision === 4) {
            answer.revision = 4;
            (answer.properties["cast.enabled"] as { value: unknown }).value = false;
          }
          return Response.json(answer);
        }
        if (method === "PATCH") {
          const sent = JSON.parse(body ?? "{}") as { if_revision?: number };
          if (revision === 3) {
            revision = 4;
            return Response.json(
              { error: { code: "revision_conflict", revision: 4 } },
              { status: 409 },
            );
          }
          if (sent.if_revision === 4) return Response.json({ revision: 5, applied: [] });
        }
        return undefined;
      },
    });
    renderApp("/settings?engine=home");
    fireEvent.change(await edit("engine.max_sessions"), { target: { value: "4" } });
    await apply();
    const conflict = await screen.findByTestId("apply-conflict");
    expect(conflict).toHaveTextContent("nothing was applied");
    expect(conflict).toHaveTextContent("cast.enabled: on (env:OUTPACE_ENABLE_CAST) to off");
    expect(screen.getByLabelText("New value for engine.max_sessions")).toHaveValue("4");
    await waitFor(() =>
      expect(screen.getByTestId("settings-snapshot")).toHaveTextContent("Revision 4"),
    );

    await apply();
    await screen.findByTestId("apply-result");
    expect(patches(fetchMock)).toEqual([
      { set: { "engine.max_sessions": 4 }, if_revision: 3 },
      { set: { "engine.max_sessions": 4 }, if_revision: 4 },
    ]);
  });

  it("keeps an edit made while Apply runs, based on the new revision", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first = true;
    const fetchMock = stubApi({
      engine: (method, url, body) => {
        if (method !== "PATCH" || !first) return undefined;
        first = false;
        // Answer the first write only after the test has edited another row.
        return gate.then(() => {
          const answer = mockAnswer(method, url, body);
          return Response.json(answer?.body, { status: answer?.status });
        }) as unknown as Response;
      },
    });
    renderApp("/settings?engine=home");
    fireEvent.change(await edit("engine.max_sessions"), { target: { value: "4" } });
    await apply();
    fireEvent.click(await screen.findByRole("button", { name: "Edit cast.enabled" }));
    fireEvent.click(screen.getByRole("switch", { name: "New value for cast.enabled" }));
    release();
    await screen.findByTestId("apply-result");
    await waitFor(() => expect(screen.getByTestId("review-bar")).toHaveTextContent("1 change"));
    await apply();
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(2));
    expect(patches(fetchMock)[1]).toEqual({ set: { "cast.enabled": false }, if_revision: 4 });
    expect(await screen.findByTestId("apply-result")).toHaveTextContent("cast.enabled");
    expect(screen.queryByTestId("apply-conflict")).toBeNull();
  });

  it("treats secrets as write-only", async () => {
    const fetchMock = stubApi();
    renderApp("/settings?engine=home");
    const set = await screen.findByRole("button", { name: "Set new value for proxy.url" });
    // Not set through the API, so there is nothing to clear.
    expect(
      within(row("proxy.url")).queryByRole("button", { name: /Clear the API value/ }),
    ).toBeNull();
    fireEvent.click(set);
    const input = screen.getByLabelText("New value for proxy.url");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "new-password");
    expect(input).toHaveValue("");
    fireEvent.change(input, { target: { value: "socks5://user:hunter2@proxy.example:1080" } });
    expect(screen.getByTestId("review-bar")).toHaveTextContent("proxy.url: new secret value");
    expect(screen.getByTestId("review-bar")).not.toHaveTextContent("hunter2");
    await apply();
    await screen.findByTestId("apply-result");
    expect(patches(fetchMock)).toEqual([
      { set: { "proxy.url": "socks5://user:hunter2@proxy.example:1080" }, if_revision: 3 },
    ]);
    await waitFor(() => expect(screen.queryByLabelText("New value for proxy.url")).toBeNull());
    expect(document.body.innerHTML).not.toContain("hunter2");

    // Now an API value: Clear removes it.
    fireEvent.click(
      await screen.findByRole("button", { name: "Clear the API value of proxy.url" }),
    );
    expect(row("proxy.url")).toHaveTextContent("Clear the API value");
    await apply();
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(2));
    expect(patches(fetchMock)[1]).toEqual({ unset: ["proxy.url"], if_revision: 4 });
  });

  it("edits lists without sending an empty one", async () => {
    const fetchMock = stubApi();
    renderApp("/settings?engine=home");
    await edit("http.allowed_hosts");
    fireEvent.click(screen.getByRole("button", { name: "Remove item 2" }));
    fireEvent.change(screen.getByLabelText("New value for http.allowed_hosts, item 1"), {
      target: { value: "" },
    });
    expect(within(row("http.allowed_hosts")).getByRole("alert")).toHaveTextContent(
      "Add at least one item",
    );
    fireEvent.change(screen.getByLabelText("New value for http.allowed_hosts, item 1"), {
      target: { value: "tv.example" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add item" }));
    fireEvent.change(screen.getByLabelText("New value for http.allowed_hosts, item 2"), {
      target: { value: "media.example" },
    });
    await apply();
    await screen.findByTestId("apply-result");
    expect(patches(fetchMock)).toEqual([
      { set: { "http.allowed_hosts": ["tv.example", "media.example"] }, if_revision: 3 },
    ]);
  });

  it("keeps rows the engine marks not writable read-only", async () => {
    stubApi({
      engine: (method, url) => {
        if (method !== "GET" || !url.startsWith("/e/home/properties")) return undefined;
        const answer = mockProperties();
        (
          answer.properties["engine.max_sessions"] as { meta: { api_writable: boolean } }
        ).meta.api_writable = false;
        return Response.json(answer);
      },
    });
    renderApp("/settings?engine=home");
    await screen.findByRole("button", { name: "Edit cast.enabled" });
    expect(screen.queryByRole("button", { name: "Edit engine.max_sessions" })).toBeNull();
  });

  it("falls back to reading only when the engine does not take writes", async () => {
    stubApi({
      engine: (method) => (method === "PATCH" ? new Response(null, { status: 405 }) : undefined),
    });
    renderApp("/settings?engine=home");
    fireEvent.change(await edit("engine.max_sessions"), { target: { value: "4" } });
    await apply();
    expect(await screen.findByTestId("write-unsupported")).toHaveTextContent("read-only");
    expect(screen.queryByRole("button", { name: "Edit cast.enabled" })).toBeNull();
    expect(screen.queryByTestId("review-bar")).toBeNull();
  });

  it("offers no editing on an engine without GET /properties", async () => {
    stubApi();
    renderApp("/settings?engine=nas");
    await screen.findByText(/does not report runtime properties/);
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
    expect(screen.queryByRole("button", { name: /Save to config file/ })).toBeNull();
  });

  it("saves to the config file and warns about shadowed values", async () => {
    const fetchMock = stubApi();
    renderApp("/settings?engine=home");
    fireEvent.click(await screen.findByRole("button", { name: /Save to config file/ }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("/var/lib/outpace/outpace.toml");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    const result = await screen.findByTestId("save-result");
    const save = fetchMock.mock.calls.find(([url]) => url === "/e/home/properties/save");
    expect(save?.[1]?.method).toBe("POST");
    expect(JSON.parse(String(save?.[1]?.body))).toEqual({});
    expect(result).toHaveTextContent("to /var/lib/outpace/outpace.toml");
    expect(result).toHaveTextContent(
      "stream.hls.window_segments is saved, but the environment (OUTPACE_HLS_WINDOW_SEGMENTS) still wins over the file after a restart.",
    );
    await waitFor(() =>
      expect(
        row("store.seed.ttl_secs").querySelector('[data-source="api"]')?.getAttribute("title"),
      ).toBe("Set through the API and saved to the config file"),
    );
  });

  it("asks before overwriting a config file changed on disk", async () => {
    const bodies: unknown[] = [];
    stubApi({
      engine: (method, url, body) => {
        if (method !== "POST" || url !== "/e/home/properties/save") return undefined;
        const sent = JSON.parse(body ?? "{}") as { force?: boolean };
        bodies.push(sent);
        return sent.force
          ? Response.json({ path: "/x.toml", written: ["http.bind"], shadowed: [] })
          : Response.json({ error: { code: "config_file_changed" } }, { status: 409 });
      },
    });
    renderApp("/settings?engine=home");
    fireEvent.click(await screen.findByRole("button", { name: /Save to config file/ }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }),
    );
    const changed = await screen.findByTestId("save-file-changed");
    fireEvent.click(within(changed).getByRole("button", { name: "Save anyway" }));
    expect(await screen.findByTestId("save-result")).toHaveTextContent("Saved 1 property");
    expect(bodies).toEqual([{}, { force: true }]);
  });

  it("hides Save on an engine that cannot save", async () => {
    stubApi({
      engine: (method, url) =>
        method === "POST" && url === "/e/home/properties/save"
          ? new Response(null, { status: 405 })
          : undefined,
    });
    renderApp("/settings?engine=home");
    fireEvent.click(await screen.findByRole("button", { name: /Save to config file/ }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save" }),
    );
    expect(await screen.findByTestId("save-unsupported")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save to config file/ })).toBeNull();
    // Editing still works.
    expect(screen.getByRole("button", { name: "Edit cast.enabled" })).toBeInTheDocument();
  });
});

describe("pendingExplanation", () => {
  it("mentions held changes only when one is held", () => {
    expect(pendingExplanation(false)).toMatch(/^They take effect when the engine restarts\./);
    expect(pendingExplanation(false)).not.toMatch(/held/);
    expect(pendingExplanation(false, true)).toMatch(/A change marked now that is held waits/);
  });
});
