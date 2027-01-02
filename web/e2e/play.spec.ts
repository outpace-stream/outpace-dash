import { expect, type Page, test } from "@playwright/test";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "0123456789abcdef0123456789abcdef01234567";

const TVBUS = "12R813tVL89596Gs7ZZzu69PJGfA1ayFy9S9nbRBXKtr5iJpZGo";

const viewports = [
  { name: "phone", width: 360, height: 760 },
  { name: "desktop", width: 1280, height: 800 },
];

async function expectNoHorizontalOverflow(page: Page) {
  const result = await page.evaluate(() => {
    document.documentElement.style.overflowX = "visible";
    document.body.style.overflowX = "visible";
    const width = window.innerWidth;
    const offenders = [...document.querySelectorAll("body *")]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.right > width + 1;
      })
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`.slice(0, 120));
    const scrollWidth = document.documentElement.scrollWidth;
    document.documentElement.style.overflowX = "";
    document.body.style.overflowX = "";
    return { scrollWidth, width, offenders };
  });
  expect(result.offenders).toEqual([]);
  expect(result.scrollWidth).toBeLessThanOrEqual(result.width);
}

const streamInput = (page: Page) => page.getByRole("textbox", { name: "Stream" });
const formButton = (page: Page, name: string) =>
  page.getByRole("form", { name: "Play a stream" }).getByRole("button", { name, exact: true });

for (const viewport of viewports) {
  const phone = viewport.width < 640;
  /** The section navigation shown at this width: the phone tab bar or the sidebar. */
  const nav = (page: Page) => page.getByRole("navigation", { name: phone ? "Tabs" : "Sections" });
  /** The Now playing entry: in the sidebar, or in the More sheet on a phone. */
  const openNowPlaying = async (page: Page) => {
    if (phone) await nav(page).getByRole("button", { name: "More" }).click();
    await page.getByTestId("now-playing").filter({ visible: true }).click();
  };
  test.describe(`play ${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("validates and normalizes input", async ({ page }) => {
      await page.goto("/play?engine=home");
      await streamInput(page).fill("0123abc");
      await expect(
        page.getByText("Ids are 40 hexadecimal characters; this one has 7."),
      ).toBeVisible();
      await streamInput(page).fill(`acestream://${ID}`);
      await expect(page.getByText(`Content id: ace/cid:${ID}`)).toBeVisible();
      await streamInput(page).fill(ID);
      await page.getByLabel(/Treat as an infohash/).check();
      await expect(page.getByText(`Infohash: ace/ih:${ID}`)).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test("plays a tvbus:// link, and explains an engine without TVBus", async ({ page }) => {
      await page.goto("/play?engine=nas");
      await streamInput(page).fill(`tvbus://${TVBUS}`);
      await expect(page.getByTestId("tvbus-off")).toContainText("TVBus is off on NAS");
      await expect(formButton(page, "Watch in browser")).toBeDisabled();
      await expectNoHorizontalOverflow(page);
      if (process.env.SCREENSHOTS) {
        await page.screenshot({ path: `test-results/tvbus-off-${viewport.name}.png` });
      }
      await page.goto("/play?engine=home");
      await streamInput(page).fill(`TVBus://${TVBUS}`);
      await expect(page.getByText(`TVBus channel (experimental): tvbus/${TVBUS}`)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      const manifest = page.waitForRequest((request) =>
        request.url().endsWith(`/e/home/streams/tvbus/${TVBUS}.m3u8`),
      );
      await formButton(page, "Watch in browser").click();
      await manifest;
      await expect(page.getByTestId("player").getByRole("status")).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test("a running TVBus stream's details fit", async ({ page }) => {
      await page.goto("/overview?engine=home");
      await page
        .getByRole(phone ? "list" : "table", { name: "Activity" })
        .getByRole("button", { name: /^12R8…pZGo/ })
        .click();
      const detail = page.getByRole(phone ? "dialog" : "region", { name: "Stream detail" });
      await expect(detail.getByText("3 peers").or(detail.getByText("Peers served"))).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (process.env.SCREENSHOTS) {
        await page.screenshot({ path: `test-results/tvbus-detail-${viewport.name}.png` });
      }
      await detail.getByRole("tab", { name: "Peers" }).click();
      await expect(detail.getByText("192.0.2.30:4100").filter({ visible: true })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      if (process.env.SCREENSHOTS) {
        await page.screenshot({ path: `test-results/tvbus-peers-${viewport.name}.png` });
      }
      await detail.getByRole("tab", { name: "Pieces" }).click();
      await expect(detail.getByTestId("piece-strip")).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test("start shows the phase progression", async ({ page }) => {
      await page.goto("/play?engine=home");
      await streamInput(page).fill(`magnet:?xt=urn:btih:${ID}&dn=Synthetic`);
      await formButton(page, "Start headless").click();
      const panel = page.getByTestId("start-panel");
      await expect(panel.getByRole("list", { name: "Start progress" })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expect(panel.getByText(/Media is flowing/)).toBeVisible({ timeout: 10_000 });
    });

    test("player loads on the proxied manifest", async ({ page }) => {
      await page.goto("/play?engine=home");
      await streamInput(page).fill(ID);
      const manifest = page.waitForRequest((request) =>
        request.url().endsWith(`/e/home/streams/ace/cid:${ID}.m3u8`),
      );
      await formButton(page, "Watch in browser").click();
      await manifest;
      const player = page.getByTestId("player");
      await expect(player.getByRole("status")).toBeVisible();
      if (viewport.width < 640) {
        // Full screen on a phone.
        const box = await player.boundingBox();
        expect(box).toEqual({ x: 0, y: 0, width: viewport.width, height: viewport.height });
      }
      await expectNoHorizontalOverflow(page);
      await player.getByRole("button", { name: "Stop playback" }).click();
      await expect(player).toBeHidden();
    });

    test("external HLS origin shows the fallback with the engine URL", async ({ page }) => {
      await page.route("**/e/home/streams/ace/*.m3u8", (route) =>
        route.fulfill({
          status: 502,
          json: { error: { code: "external_redirect", message: "redirected" } },
        }),
      );
      await page.goto("/play?engine=home");
      await streamInput(page).fill(ID);
      await formButton(page, "Watch in browser").click();
      const fallback = page.getByTestId("playback-fallback");
      await expect(fallback.getByText("External HLS source")).toBeVisible();
      const url = `http://192.168.1.10:6878/streams/ace/cid:${ID}.m3u8`;
      await expect(fallback.getByRole("textbox", { name: "Engine URL" })).toHaveValue(url);
      await expect(fallback.getByRole("link", { name: "Open in VLC" })).toHaveAttribute(
        "href",
        `vlc://${url}`,
      );
      await expectNoHorizontalOverflow(page);
      // Cast hands the engine the stream id; the picker lists the engine's renderers.
      await fallback.getByRole("button", { name: "Cast" }).click();
      const picker = page.getByRole("dialog", { name: `Cast cid:${ID}` });
      await expect(picker.getByRole("button", { name: /^Cast to / })).toHaveCount(3);
      await expectNoHorizontalOverflow(page);
    });

    test("origin on start, without a public URL, needs another address", async ({ page }) => {
      await page.goto("/play?engine=nas");
      await streamInput(page).fill(`ih:${ID}`);
      await formButton(page, "Start headless").click();
      const fallback = page.getByTestId("playback-fallback");
      await expect(fallback.getByText("External HLS source")).toBeVisible();
      await expect(fallback.getByText(/does not relay external sources/)).toBeVisible();
      await expect(fallback.getByRole("button", { name: "Copy URL" })).toBeDisabled();
      await expectNoHorizontalOverflow(page);
      await fallback.getByRole("button", { name: "Change address" }).click();
      await expect(page.getByRole("dialog", { name: "Address in links" })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test("the address setting changes the links and fits the screen", async ({
      page,
      context,
      baseURL,
    }) => {
      await context.addCookies([
        { name: "outpace-dash-mock-addresses", value: crypto.randomUUID(), url: baseURL },
      ]);
      await page.goto("/play?engine=home");
      await streamInput(page).fill(ID);
      const openSetting = async () => {
        await page.getByRole("button", { name: /Change engine$/ }).click();
        await page.getByRole("menuitem", { name: /^Address in links/ }).click();
      };
      const done = page.getByRole("button", { name: "Done" });
      await openSetting();
      await expect(page.getByRole("radio", { name: /^Localhost/ })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.getByRole("radio", { name: /priv0/ }).click();
      await done.click();
      const vlc = page.getByRole("link", { name: "Open in VLC" }).first();
      await expect(vlc).toHaveAttribute("href", /^vlc:\/\/http:\/\/192\.168\.100\.10:6878\//);
      await openSetting();
      await page.getByRole("button", { name: /Add or remove addresses/ }).click();
      const dialog = page.getByRole("dialog", { name: "Saved addresses" });
      await dialog.getByLabel("Name").fill("Reverse proxy at the office with a long name");
      await dialog.getByLabel("Address", { exact: true }).fill("https://tv.example.com/outpace/");
      await expectNoHorizontalOverflow(page);
      await dialog.getByRole("button", { name: "Save and use" }).click();
      await expect(dialog).toBeHidden();
      await done.click();
      await expect(vlc).toHaveAttribute("href", /^vlc:\/\/https:\/\/tv\.example\.com\/outpace\//);
      await page.reload();
      await streamInput(page).fill(ID);
      await expect(vlc).toHaveAttribute("href", /tv\.example\.com/);
      await openSetting();
      await expect(page.getByRole("radio", { name: /^Reverse proxy/ })).toHaveAccessibleName(
        /https:\/\/tv\.example\.com\/outpace/,
      );
      await expectNoHorizontalOverflow(page);
    });

    test("search lists results with actions and watches on Now playing", async ({ page }) => {
      await page.goto("/search?engine=home");
      await page.getByRole("searchbox", { name: "Search stream names" }).fill("synthetic");
      await page.getByRole("button", { name: "Search", exact: true }).click();
      const results = page.getByTestId("search-result");
      await expect(results).toHaveCount(4);
      await expect(results.first().getByTestId("result-source")).toHaveText("AceStream");
      await expect(page.getByRole("checkbox", { name: "AceStream" })).toBeChecked();
      await expect(
        results.nth(3).getByRole("button", { name: /^Watch in browser/ }),
      ).toBeDisabled();
      await expect(results.first().getByRole("link", { name: /^Open in VLC/ })).toHaveAttribute(
        "href",
        `vlc://http://192.168.1.10:6878/streams/ace/ih:${ID}`,
      );
      await expectNoHorizontalOverflow(page);
      await results
        .first()
        .getByRole("button", { name: /^Watch in browser/ })
        .click();
      await expect(page).toHaveURL(/\/watch\?engine=home$/);
      await expect(page.getByTestId("player-slot").getByTestId("player")).toBeVisible();
      await expect(page.getByTestId("watch-title")).toHaveText("Synthetic Demo Channel 1");
      await expect(page.getByRole("region", { name: "Pop-up player" })).toBeHidden();
      await expectNoHorizontalOverflow(page);
    });

    test("the navigation has separate Play and Search entries", async ({ page }) => {
      await page.goto("/play?engine=home");
      const nav =
        viewport.width < 640
          ? page.getByRole("navigation", { name: "Tabs" })
          : page.getByRole("navigation", { name: "Sections" });
      await expect(page.getByRole("tab", { name: "Search" })).toHaveCount(0);
      await nav.getByRole("link", { name: "Search", exact: true }).click();
      await expect(page).toHaveURL(/\/search\?engine=home$/);
      await expect(page.getByRole("searchbox", { name: "Search stream names" })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await nav.getByRole("link", { name: "Play", exact: true }).click();
      await expect(streamInput(page)).toBeVisible();
    });

    test("removes a history entry and clears the engine's history", async ({ page, baseURL }) => {
      // Its own mock session, so the other tests still see the full history.
      await page.context().addCookies([
        {
          name: "outpace-dash-mock-history",
          value: `remove-${viewport.name}-${Date.now()}`,
          url: baseURL ?? "http://127.0.0.1",
        },
      ]);
      await page.goto("/play?engine=home");
      const history = page.getByRole("region", { name: "Play history" });
      const rows = history.getByTestId("history-row");
      await expect(rows).toHaveCount(3);
      await expectNoHorizontalOverflow(page);

      // Search narrows the list, by name, id or engine.
      const search = history.getByRole("searchbox", { name: "Search history" });
      await search.fill("channel 2");
      await expect(rows).toHaveCount(1);
      await expectNoHorizontalOverflow(page);
      if (process.env.SCREENSHOTS) {
        await page.screenshot({
          path: `test-results/screenshots/history-search-${viewport.name}.png`,
        });
      }
      await search.fill("");
      await expect(rows).toHaveCount(3);

      await history.getByRole("button", { name: `Remove ih:${ID} from history` }).click();
      await expect(rows).toHaveCount(2);
      await page.reload();
      await expect(rows).toHaveCount(2);

      await history.getByRole("button", { name: "Clear history" }).click();
      const dialog = page.getByRole("alertdialog", { name: "Clear the history of Home server?" });
      await expect(dialog.getByText(/This removes 1 entry that Home server/)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await dialog.getByRole("button", { name: "Clear 1 entry" }).click();
      await expect(dialog).toBeHidden();
      // The NAS entry stays; focus starts again from the list heading.
      await expect(rows).toHaveCount(1);
      await expect(history.getByRole("heading", { name: "History" })).toBeFocused();
      await expectNoHorizontalOverflow(page);
    });

    test("leaving Now playing pops the player out, its entry docks it again", async ({ page }) => {
      await page.goto("/play?engine=home");
      await expect(page.getByRole("tablist")).toHaveCount(0);
      await expect(page.getByTestId("now-playing")).toHaveCount(0);
      await streamInput(page).fill(ID);
      await formButton(page, "Watch in browser").click();
      await expect(page).toHaveURL(/\/watch\?engine=home$/);
      const popup = page.getByRole("region", { name: "Pop-up player" });
      await expect(page.getByTestId("player-slot").getByTestId("player")).toBeVisible();
      if (phone) {
        // The inline player covers the phone screen: Pop out first.
        await page.getByRole("button", { name: "Pop out player" }).click();
      }
      await nav(page).getByRole("link", { name: "Play", exact: true }).click();
      await expect(streamInput(page)).toBeVisible();
      await expect(popup).toBeVisible();
      await expect(page.getByTestId("player-slot")).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await openNowPlaying(page);
      await expect(page).toHaveURL(/\/watch\?engine=home$/);
      await expect(page.getByTestId("player-slot").getByTestId("player")).toBeVisible();
      await expect(popup).toBeHidden();
    });

    test("Pop out on Now playing leaves a way back, and Stop returns to Play", async ({ page }) => {
      await page.goto("/play?engine=home");
      await streamInput(page).fill(ID);
      await formButton(page, "Watch in browser").click();
      await page.getByRole("button", { name: "Pop out player" }).click();
      const popup = page.getByRole("region", { name: "Pop-up player" });
      await expect(popup).toBeVisible();
      const placeholder = page.getByTestId("stream-popped-out");
      await expect(placeholder).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await placeholder.getByRole("button", { name: "Show it here" }).click();
      await expect(page.getByTestId("player-slot").getByTestId("player")).toBeVisible();
      await expect(placeholder).toBeHidden();
      await page.getByRole("button", { name: "Stop playback" }).click();
      await expect(page.getByTestId("player")).toBeHidden();
      await expect(page).toHaveURL(/\/play\?engine=home$/);
      await expect(streamInput(page)).toBeVisible();
      await expect(streamInput(page)).toBeFocused();
      // The Now playing entry goes with the player.
      await expect(page.getByTestId("now-playing")).toHaveCount(0);
    });

    test("the Now playing entry names the stream and marks its page", async ({ page }) => {
      const long = `A synthetic stream with a very long name ${"that keeps going ".repeat(8)}`;
      // The engine's status names the stream; a long name is truncated in the entry.
      await page.route(
        (url) => url.pathname === `/e/home/streams/ace/cid:${ID}/status`,
        (route) =>
          route.fulfill({
            json: {
              network: "ace",
              id: `cid:${ID}`,
              phase: "buffering",
              peers: 0,
              metadata: { title: long },
            },
          }),
      );
      await page.goto("/play?engine=home");
      await streamInput(page).fill(ID);
      await formButton(page, "Watch in browser").click();
      await expect(page.getByTestId("player-slot").getByTestId("player")).toBeVisible();
      if (phone) {
        await page.getByRole("button", { name: "Pop out player" }).click();
        await nav(page).getByRole("button", { name: "More" }).click();
      }
      const entry = page.getByTestId("now-playing").filter({ visible: true });
      await expect(entry).toHaveAttribute("title", `${long} (cid:${ID})`);
      await expect(entry).toHaveAttribute("aria-current", "page");
      await expectNoHorizontalOverflow(page);
      const rect = await entry.boundingBox();
      expect(rect && rect.x + rect.width).toBeLessThanOrEqual(viewport.width);
    });

    test("an engine without search disables its entry", async ({ page }) => {
      await page.goto("/play?engine=nas");
      const nav =
        viewport.width < 640
          ? page.getByRole("navigation", { name: "Tabs" })
          : page.getByRole("navigation", { name: "Sections" });
      await expect(nav.getByRole("button", { name: /^Search/ })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await page.goto("/search?engine=nas");
      await expect(page.getByTestId("search-off")).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  });
}

test("play screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  const dir = "test-results/screenshots";
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/play?engine=home");
    await expect(page.getByTestId("history-row")).toHaveCount(3);
    await page.screenshot({ path: `${dir}/play-history-${viewport.name}.png`, fullPage: true });
    await page.goto("/search?engine=home");
    await page.getByRole("searchbox", { name: "Search stream names" }).fill("synthetic");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByTestId("search-result")).toHaveCount(4);
    await page.screenshot({ path: `${dir}/play-search-${viewport.name}.png`, fullPage: true });
    await page.goto("/play?engine=home");
    await streamInput(page).fill(ID);
    await formButton(page, "Start headless").click();
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `${dir}/play-start-${viewport.name}.png`, fullPage: true });

    await page.getByTestId("start-panel").getByRole("button", { name: "Watch in browser" }).click();
    await expect(page.getByTestId("player").getByRole("status")).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}/play-player-${viewport.name}.png` });

    await page.goto("/play?engine=nas");
    await streamInput(page).fill(ID);
    await formButton(page, "Watch in browser").click();
    await expect(page.getByTestId("playback-fallback")).toBeVisible();
    await page.screenshot({ path: `${dir}/play-origin-fallback-${viewport.name}.png` });
  }
  await page.route("**/e/home/streams/ace/*.m3u8", (route) =>
    route.fulfill({ status: 502, json: { error: { code: "external_redirect" } } }),
  );
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/play?engine=home");
  await streamInput(page).fill(ID);
  await formButton(page, "Watch in browser").click();
  await expect(page.getByTestId("playback-fallback")).toBeVisible();
  await page.screenshot({ path: `${dir}/play-fallback-public-url-phone.png` });
});
