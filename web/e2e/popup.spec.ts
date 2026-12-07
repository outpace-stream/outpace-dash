import { expect, type Locator, type Page, test } from "@playwright/test";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "0123456789abcdef0123456789abcdef01234567";
const MANIFEST = `/e/home/streams/ace/cid:${ID}.m3u8`;
const KILL = `/e/home/streams/ace/cid%3A${ID}`;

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

/**
 * Plays the placeholder stream on the Play page. The manifest request is held open (never
 * answered), so hls.js makes exactly one: a second request means the player was recreated.
 */
async function playOnPlayPage(page: Page) {
  const manifests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith(MANIFEST)) manifests.push(request.method());
  });
  await page.route(`**${MANIFEST}`, () => {
    // Held open on purpose.
  });
  await page.goto("/play?engine=home");
  await page.getByRole("textbox", { name: "Stream" }).fill(ID);
  await page
    .getByRole("form", { name: "Play a stream" })
    .getByRole("button", { name: "Play", exact: true })
    .click();
  await expect.poll(() => manifests.length).toBe(1);
  const video = page.getByTestId("player").locator("video");
  await video.evaluate((element) => {
    (element as HTMLVideoElement & { marker?: string }).marker = "first";
  });
  return { manifests, video };
}

/** Leaves the Play page through the shell's navigation. */
async function goToBroadcasts(page: Page, phone: boolean) {
  if (phone) {
    // The inline player covers the phone screen: Pop out first, then use the tab bar.
    await page.getByRole("button", { name: "Pop out player" }).click();
    await page
      .getByRole("navigation", { name: "Tabs" })
      .getByRole("link", { name: /^Broadcast/ })
      .click();
  } else {
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("link", { name: /^Broadcast/ })
      .click();
  }
  await expect(page).toHaveURL(/\/broadcasts/);
}

async function box(locator: Locator) {
  const value = await locator.boundingBox();
  if (!value) throw new Error("not visible");
  return value;
}

/** The pop-up stays inside the viewport and above the phone tab bar. */
async function expectInside(page: Page, popup: Locator) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("no viewport");
  const rect = await box(popup);
  expect(rect.x).toBeGreaterThanOrEqual(0);
  expect(rect.y).toBeGreaterThanOrEqual(0);
  expect(rect.x + rect.width).toBeLessThanOrEqual(viewport.width);
  expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height);
  const tabs = page.getByRole("navigation", { name: "Tabs" });
  if (await tabs.isVisible()) {
    expect(rect.y + rect.height).toBeLessThanOrEqual((await box(tabs)).y);
  }
  return rect;
}

for (const viewport of viewports) {
  const phone = viewport.width < 640;
  test.describe(`pop-up player ${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("keeps playing in the pop-up after navigation, with no new manifest request", async ({
      page,
    }) => {
      const { manifests, video } = await playOnPlayPage(page);
      await goToBroadcasts(page, phone);
      const popup = page.getByRole("region", { name: "Pop-up player" });
      await expect(popup).toBeVisible();
      await expect(popup.getByText("Home server")).toBeVisible();
      // The same element, moved: the marker set on the Play page is still there.
      const marker = await popup
        .locator("video")
        .evaluate((element) => (element as HTMLVideoElement & { marker?: string }).marker);
      expect(marker).toBe("first");
      expect(await video.count()).toBe(1);
      await page.waitForTimeout(1500);
      expect(manifests).toEqual(["GET"]);
      await expectInside(page, popup);
      await expectNoHorizontalOverflow(page);

      // Expand docks it back on the Play page, still the same element and request.
      await popup.getByRole("button", { name: "Expand player" }).click();
      await expect(page).toHaveURL(/\/play/);
      await expect(popup).toBeHidden();
      const docked = page.getByTestId("player-slot").locator("video");
      expect(
        await docked.evaluate(
          (element) => (element as HTMLVideoElement & { marker?: string }).marker,
        ),
      ).toBe("first");
      expect(manifests).toEqual(["GET"]);
    });

    test("drags within the viewport and snaps to a corner", async ({ page }) => {
      await playOnPlayPage(page);
      await goToBroadcasts(page, phone);
      const popup = page.getByRole("region", { name: "Pop-up player" });
      const handle = page.getByTestId("player-popup-handle");
      const start = await expectInside(page, popup);

      const from = await box(handle);
      await page.mouse.move(from.x + 20, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(-400, -400, { steps: 8 });
      // Mid-drag, clamped to the viewport.
      await expectInside(page, popup);
      await page.mouse.up();
      await expect.poll(async () => Math.round((await box(popup)).x)).toBe(12);
      const topLeft = await expectInside(page, popup);
      expect(topLeft.y).toBeLessThan(start.y);

      const grab = await box(handle);
      await page.mouse.move(grab.x + 20, grab.y + grab.height / 2);
      await page.mouse.down();
      await page.mouse.move(-400, viewport.height + 400, { steps: 8 });
      await expectInside(page, popup);
      await page.mouse.up();
      const bottomLeft = await expectInside(page, popup);
      expect(Math.round(bottomLeft.x)).toBe(12);
      await expect.poll(async () => (await box(popup)).y).toBeGreaterThan(start.y - 1);

      // The corner is remembered for the session (the default is bottom right).
      await page.reload();
      await playOnPlayPage(page);
      await goToBroadcasts(page, phone);
      await expect(popup).toBeVisible();
      expect(Math.round((await box(popup)).x)).toBe(12);
    });

    test("Close tears the player down", async ({ page }) => {
      const { manifests } = await playOnPlayPage(page);
      await goToBroadcasts(page, phone);
      const popup = page.getByRole("region", { name: "Pop-up player" });
      await popup.getByRole("button", { name: "Close player" }).click();
      await expect(popup).toBeHidden();
      await expect(page.locator("video")).toHaveCount(0);
      expect(manifests).toEqual(["GET"]);
    });

    test("Stop stream sends DELETE after confirmation", async ({ page }) => {
      await playOnPlayPage(page);
      await goToBroadcasts(page, phone);
      const deletes: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "DELETE") deletes.push(new URL(request.url()).pathname);
      });
      const popup = page.getByRole("region", { name: "Pop-up player" });
      await popup.getByRole("button", { name: "Stop stream" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      expect(deletes).toEqual([]);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(popup).toBeVisible();
      expect(deletes).toEqual([]);

      await popup.getByRole("button", { name: "Stop stream" }).click();
      const killed = page.waitForRequest(
        (request) => request.method() === "DELETE" && request.url().endsWith(KILL),
      );
      await dialog.getByRole("button", { name: "Stop stream" }).click();
      await killed;
      await expect(popup).toBeHidden();
      await expect(page.locator("video")).toHaveCount(0);
      expect(deletes).toEqual([KILL]);
    });
  });
}

test.describe("pop-up fallback 360px", () => {
  test.use({ viewport: { width: 360, height: 760 } });

  test("an external origin's fallback stays compact in the pop-up", async ({ page }) => {
    await page.route(`**${MANIFEST}`, (route) =>
      route.fulfill({
        status: 502,
        json: { error: { code: "external_redirect", message: "redirected" } },
      }),
    );
    await page.goto("/play?engine=home");
    await page.getByRole("textbox", { name: "Stream" }).fill(ID);
    await page
      .getByRole("form", { name: "Play a stream" })
      .getByRole("button", { name: "Play", exact: true })
      .click();
    await expect(page.getByTestId("playback-fallback")).toBeVisible();
    await goToBroadcasts(page, true);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    const fallback = popup.getByTestId("playback-fallback");
    await expect(fallback.getByText("External HLS source")).toBeVisible();
    const rect = await expectInside(page, popup);
    // Compact: it leaves most of the page visible, and the fallback scrolls inside it.
    expect(rect.height).toBeLessThanOrEqual(380);
    await expectNoHorizontalOverflow(page);
    if (process.env.SCREENSHOTS) {
      await page.screenshot({ path: "test-results/screenshots/popup-fallback-phone.png" });
    }
  });
});

test("pop-up screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  const dir = "test-results/screenshots";
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await playOnPlayPage(page);
    await goToBroadcasts(page, viewport.width < 640);
    await expect(page.getByRole("region", { name: "Pop-up player" })).toBeVisible();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}/popup-${viewport.name}.png` });
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});
