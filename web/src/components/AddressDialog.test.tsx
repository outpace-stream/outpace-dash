import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { type FakeApi, renderApp, stubApi } from "@/test/render";

const URL = "http://100.64.0.10:6878";

function type(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } });
}

async function openDialog(api?: FakeApi) {
  const fetchMock = stubApi(api);
  renderApp("/lists?engine=home");
  const [switcher] = await screen.findAllByRole("button", { name: /Change engine$/ });
  fireEvent.keyDown(switcher as HTMLElement, { key: "Enter" });
  fireEvent.click(await screen.findByRole("menuitem", { name: /^Address in links/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Add or remove addresses/ }));
  const dialog = await screen.findByRole("dialog", { name: "Saved addresses" });
  return { dialog, fetchMock };
}

describe("saved addresses", () => {
  it("saves a named address on the dashboard and lists its name and URL", async () => {
    const { dialog, fetchMock } = await openDialog();
    type(within(dialog).getByLabelText("Name"), "Tailscale");
    type(within(dialog).getByLabelText("Address"), `${URL}/`);
    fireEvent.click(within(dialog).getByRole("button", { name: "Save and use" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(post?.[0]).toBe("/api/addresses");
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      engine: "home",
      name: "Tailscale",
      url: URL,
    });

    const item = await screen.findByRole("radio", { name: /^Tailscale/ });
    expect(item).toHaveAccessibleName(new RegExp(URL));
    expect(item).toBeChecked();
    // Every button of the page follows the one setting.
    expect(screen.getByRole("button", { name: "Download M3U", hidden: true })).toHaveAttribute(
      "title",
      `Links use ${URL}`,
    );
    expect(screen.getByRole("button", { name: "Copy M3U URL", hidden: true })).toHaveAttribute(
      "title",
      expect.stringContaining(`${URL}/playlist.m3u`),
    );

    fireEvent.click(screen.getByRole("button", { name: /Add or remove addresses/ }));
    fireEvent.click(await screen.findByRole("button", { name: `Remove Tailscale: ${URL}` }));
    await waitFor(() =>
      expect(screen.queryByRole("list", { name: "Saved addresses" })).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("radio", { name: /^Automatic/ })).toBeChecked();
  });

  it("needs a name and a valid address, and shows why the server refused", async () => {
    const { dialog } = await openDialog({
      addresses: (method) =>
        method === "GET"
          ? Response.json({ addresses: [] })
          : Response.json(
              { error: "too_many_addresses", message: "at most 16 saved addresses" },
              { status: 409 },
            ),
    });
    const save = within(dialog).getByRole("button", { name: "Save and use" });
    type(within(dialog).getByLabelText("Address"), "100.64.0.10");
    fireEvent.click(save);
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Enter a name.");
    type(within(dialog).getByLabelText("Name"), "VPN");
    fireEvent.click(save);
    expect(await within(dialog).findByText(/Enter an http/)).toBeInTheDocument();
    type(within(dialog).getByLabelText("Address"), URL);
    fireEvent.click(save);
    expect(await within(dialog).findByText("at most 16 saved addresses")).toBeInTheDocument();
  });

  it("explains that nothing can be saved without persistence", async () => {
    const { dialog } = await openDialog({
      addresses: () =>
        Response.json(
          { error: "addresses_unavailable", message: "addresses cannot be saved: disabled" },
          { status: 503 },
        ),
    });
    expect(await within(dialog).findByText(/cannot be saved: disabled/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Save and use" })).not.toBeInTheDocument();
  });
});
