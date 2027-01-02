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
 * Plays the placeholder stream from the Play page; it docks on the Now playing page. The manifest
 * request is held open (never answered), so hls.js makes exactly one: a second request means the
 * player was recreated.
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
    .getByRole("button", { name: "Watch in browser", exact: true })
    .click();
  await expect.poll(() => manifests.length).toBe(1);
  const video = page.getByTestId("player").locator("video");
  await video.evaluate((element) => {
    (element as HTMLVideoElement & { marker?: string }).marker = "first";
  });
  return { manifests, video };
}

/** Leaves the Now playing page through the shell's navigation. */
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

const HEADER_BUTTONS = [
  "Expand player",
  "Open in new tab",
  "Mute",
  "Fullscreen",
  "Stop stream",
  "Close player",
  "Resize player",
];

/** A header control; the one that opens a new tab is a link. */
function headerButton(popup: Locator, name: string) {
  return popup.getByRole(name === "Open in new tab" ? "link" : "button", { name, exact: true });
}

/** The header's buttons share one row, 44 px tall, inside the pop-up. */
async function expectOneButtonRow(popup: Locator) {
  const frame = await box(popup);
  const rects = [];
  for (const name of HEADER_BUTTONS) {
    rects.push(await box(headerButton(popup, name)));
  }
  for (const rect of rects) {
    expect(Math.abs(rect.y - rects[0].y)).toBeLessThanOrEqual(1);
    expect(rect.height).toBeGreaterThanOrEqual(44);
    expect(rect.x).toBeGreaterThanOrEqual(frame.x);
    expect(rect.x + rect.width).toBeLessThanOrEqual(frame.x + frame.width);
  }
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
      // The same element, moved: the marker set on the Now playing page is still there.
      const marker = await popup
        .locator("video")
        .evaluate((element) => (element as HTMLVideoElement & { marker?: string }).marker);
      expect(marker).toBe("first");
      expect(await video.count()).toBe(1);
      await page.waitForTimeout(1500);
      expect(manifests).toEqual(["GET"]);
      await expectInside(page, popup);
      await expectNoHorizontalOverflow(page);

      // Expand docks it back on the Now playing page, still the same element and request.
      await popup.getByRole("button", { name: "Expand player" }).click();
      await expect(page).toHaveURL(/\/watch/);
      await expect(popup).toBeHidden();
      const docked = page.getByTestId("player-slot").locator("video");
      expect(
        await docked.evaluate(
          (element) => (element as HTMLVideoElement & { marker?: string }).marker,
        ),
      ).toBe("first");
      expect(manifests).toEqual(["GET"]);
    });

    test("stays where it is dragged, inside the viewport", async ({ page }) => {
      await playOnPlayPage(page);
      await goToBroadcasts(page, phone);
      const popup = page.getByRole("region", { name: "Pop-up player" });
      const handle = page.getByTestId("player-popup-handle");
      const start = await expectInside(page, popup);

      // Left in the middle of nowhere: it stays there, in no corner.
      const from = await box(handle);
      const dx = phone ? 0 : -333;
      await page.mouse.move(from.x + 20, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 20 + dx, from.y + from.height / 2 - 111, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(300);
      const placed = await box(popup);
      expect(Math.round(placed.x)).toBe(Math.round(start.x + dx));
      expect(Math.round(placed.y)).toBe(Math.round(start.y - 111));

      // The place is remembered for the session.
      await page.reload();
      await playOnPlayPage(page);
      await goToBroadcasts(page, phone);
      await expect.poll(async () => Math.round((await box(popup)).y)).toBe(Math.round(placed.y));
      expect(Math.round((await box(popup)).x)).toBe(Math.round(placed.x));

      // Past the edge, it stops there.
      const grab = await box(handle);
      await page.mouse.move(grab.x + 20, grab.y + grab.height / 2);
      await page.mouse.down();
      await page.mouse.move(-400, viewport.height + 400, { steps: 8 });
      await page.mouse.up();
      expect(Math.round((await expectInside(page, popup)).x)).toBe(12);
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

test.describe("pop-up on a touch phone 360px", () => {
  test.use({ viewport: { width: 360, height: 760 }, hasTouch: true, isMobile: true });

  test("44 px targets that fit, and a touch drag", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, true);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    const frame = await expectInside(page, popup);
    for (const name of HEADER_BUTTONS) {
      const rect = await box(headerButton(popup, name));
      expect(rect.width).toBeGreaterThanOrEqual(44);
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.x).toBeGreaterThanOrEqual(frame.x);
      expect(rect.x + rect.width).toBeLessThanOrEqual(frame.x + frame.width);
    }
    await expectOneButtonRow(popup);
    await expectNoHorizontalOverflow(page);
    if (process.env.SCREENSHOTS) {
      await page.screenshot({ path: "test-results/screenshots/popup-touch-phone.png" });
    }

    // A real touch stream (pointerType "touch"), dragged up and to the left.
    const handle = await box(page.getByTestId("player-popup-handle"));
    const cdp = await page.context().newCDPSession(page);
    const at = (x: number, y: number) => [{ x, y, id: 1 }];
    const x0 = handle.x + 30;
    const y0 = handle.y + handle.height / 2;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(x0, y0) });
    for (let step = 1; step <= 8; step += 1) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: at(x0 - step * 40, y0 - step * 60),
      });
    }
    await expectInside(page, popup);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    const moved = await expectInside(page, popup);
    expect(moved.y).toBeLessThan(frame.y);
    // Below the phone top bar.
    const header = await box(page.locator("header:has(~ #main)"));
    expect(moved.y).toBeGreaterThanOrEqual(header.y + header.height);
  });

  test("the header buttons stay on one row at the minimum width", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, true);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    await expect(popup).toBeVisible();
    const grip = page.getByTestId("player-popup-resize");
    // Shrink to the minimum; retried, since a late focus move can swallow a key press.
    await expect(async () => {
      await grip.focus();
      await page.keyboard.press("ArrowLeft");
      expect(Math.round((await box(popup)).width)).toBe(280);
    }).toPass();
    await expectOneButtonRow(popup);
    await expectInside(page, popup);
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("pop-up placement after a resize", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("re-places on window resize and phone orientation change", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    const edges = async () => {
      const rect = await box(popup);
      return { right: Math.round(rect.x + rect.width), bottom: Math.round(rect.y + rect.height) };
    };
    await expect.poll(edges).toEqual({ right: 1268, bottom: 788 });
    await page.setViewportSize({ width: 900, height: 600 });
    await expect.poll(edges).toEqual({ right: 888, bottom: 588 });
    // A phone in portrait, then turned to landscape: still in its corner, above the tab bar.
    await page.setViewportSize({ width: 360, height: 760 });
    await expect.poll(async () => (await edges()).right).toBe(348);
    await expectInside(page, popup);
    await page.setViewportSize({ width: 760, height: 360 });
    await expect.poll(async () => (await edges()).right).toBe(748);
    await expectInside(page, popup);
    await expectNoHorizontalOverflow(page);
  });

  test("Expand puts focus on the docked player", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    await page
      .getByRole("region", { name: "Pop-up player" })
      .getByRole("button", { name: "Expand player" })
      .click();
    await expect(page.getByRole("button", { name: "Pop out player" })).toBeFocused();
    // Play has no player of its own: the pop-up stays there.
    await goToBroadcasts(page, false);
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("link", { name: /^Play/ })
      .click();
    await expect(page).toHaveURL(/\/play/);
    await expect(page.getByRole("region", { name: "Pop-up player" })).toBeVisible();
    // The sidebar's Now playing entry docks it again.
    await page.getByRole("navigation", { name: "Now playing" }).getByRole("link").click();
    await expect(page).toHaveURL(/\/watch/);
    await expect(page.getByRole("region", { name: "Pop-up player" })).toBeHidden();
    await expect(page.getByTestId("player-slot").getByTestId("player")).toBeVisible();
  });
});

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
      .getByRole("button", { name: "Watch in browser", exact: true })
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

/** The pop-up's box and its video area's box. */
async function measure(page: Page) {
  const popup = page.getByRole("region", { name: "Pop-up player" });
  const area = await box(popup.locator("video").locator(".."));
  return { popup: await box(popup), area };
}

/** The video area keeps 16:9 (no metadata in the mock) within a pixel. */
function expectRatio(area: { width: number; height: number }, ratio = 16 / 9) {
  expect(Math.abs(area.height - area.width / ratio)).toBeLessThanOrEqual(1);
}

type Zone = "-1,-1" | "1,-1" | "-1,1" | "1,1" | "-1,0";

/** Pulls an edge or corner of the pop-up (the top left corner unless given). */
async function dragResize(page: Page, dx: number, dy: number, zone: Zone = "-1,-1") {
  const pulled = page.locator(`[data-resize="${zone}"]`).filter({ visible: true });
  const handle = await box(pulled);
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

test.describe("pop-up resizing 1280px", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("resizes from an edge or corner, keeping the video's ratio and the same player", async ({
    page,
  }) => {
    const { manifests } = await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    const before = await measure(page);
    expectRatio(before.area);

    // Pulling the top left corner out grows it, with the bottom right one still.
    await dragResize(page, -200, -20);
    const after = await measure(page);
    expect(Math.round(after.popup.width)).toBe(Math.round(before.popup.width) + 200);
    expectRatio(after.area);
    expect(Math.round(after.popup.x + after.popup.width)).toBe(1268);
    expect(Math.round(after.popup.y + after.popup.height)).toBe(788);

    // A side does the same; the other corners keep theirs still.
    await dragResize(page, 100, 0, "-1,0");
    expect(Math.round((await measure(page)).popup.width)).toBe(Math.round(after.popup.width) - 100);
    const settled = await box(popup);
    await dragResize(page, -60, 0, "1,1");
    const pulled = await box(popup);
    expect(Math.round(pulled.width)).toBe(Math.round(settled.width) - 60);
    expect(Math.round(pulled.x)).toBe(Math.round(settled.x));
    expect(Math.round(pulled.y)).toBe(Math.round(settled.y));

    // Smaller again, down to the minimum.
    await dragResize(page, 2000, 0);
    const smallest = await measure(page);
    expect(Math.round(smallest.popup.width)).toBe(280);
    expectRatio(smallest.area);

    // Neither the video element nor its hls.js instance was recreated.
    const marker = await popup
      .locator("video")
      .evaluate((element) => (element as HTMLVideoElement & { marker?: string }).marker);
    expect(marker).toBe("first");
    expect(manifests).toEqual(["GET"]);
  });

  test("clamps to the viewport edge and on a window resize", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    const popup = page.getByRole("region", { name: "Pop-up player" });

    await dragResize(page, -3000, -3000);
    const largest = await expectInside(page, popup);
    // As wide as the free area allows (1280 minus 12 px margins), or as tall.
    const widest = Math.round(largest.width) === 1256;
    const tallest = Math.round(largest.y) <= 12;
    expect(widest || tallest).toBe(true);
    expect(Math.round(largest.x)).toBeGreaterThanOrEqual(12);
    expectRatio((await measure(page)).area);

    // A smaller window clamps it back inside, still in proportion.
    await page.setViewportSize({ width: 900, height: 600 });
    await expect
      .poll(async () => Math.round((await box(popup)).x + (await box(popup)).width))
      .toBe(888);
    const clamped = await expectInside(page, popup);
    expect(clamped.x).toBeGreaterThanOrEqual(12);
    expect(clamped.y).toBeGreaterThanOrEqual(0);
    expectRatio((await measure(page)).area);
    await expectNoHorizontalOverflow(page);
  });

  test("resizes with the keyboard and remembers the size across a reload", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    const start = Math.round((await box(popup)).width);
    const handle = page.getByTestId("player-popup-handle");
    await expect(page.getByTestId("player-popup-resize")).toBeHidden();
    await handle.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(async () => Math.round((await box(popup)).width)).toBe(start + 32);
    await page.keyboard.press("Shift+ArrowDown");
    await expect.poll(async () => Math.round((await box(popup)).width)).toBe(start + 64);
    await page.keyboard.press("Shift+ArrowLeft");
    await expect.poll(async () => Math.round((await box(popup)).width)).toBe(start + 32);
    expectRatio((await measure(page)).area);
    await expectInside(page, popup);
    // Without Shift, the arrows move it.
    const before = await box(popup);
    await page.keyboard.press("ArrowUp");
    await expect.poll(async () => Math.round((await box(popup)).y)).toBe(Math.round(before.y) - 32);

    await dragResize(page, -150, 0);
    const chosen = Math.round((await box(popup)).width);
    expect(chosen).toBe(start + 182);

    await page.reload();
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    await expect(popup).toBeVisible();
    await expect.poll(async () => Math.round((await box(popup)).width)).toBe(chosen);
    expectRatio((await measure(page)).area);
    // Moving still works, and the size comes along.
    const grip = await box(page.getByTestId("player-popup-handle"));
    await page.mouse.move(grip.x + 40, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(-400, -400, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await box(popup)).x)).toBe(12);
    expect(Math.round((await box(popup)).width)).toBe(chosen);
  });
});

test.describe("pop-up gestures 1280px", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("a resize held while the pop-up hides does not continue later", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    const start = await box(popup);
    const grip = await box(page.locator('[data-resize="-1,-1"]'));
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    // Expand while the button is still held (as a keyboard or a second pointer could).
    await popup.getByRole("button", { name: "Expand player" }).evaluate((button) => {
      (button as HTMLButtonElement).click();
    });
    await expect(popup).toBeHidden();
    // The release never reaches the pop-up (as when it lands outside the window).
    await page.evaluate(() => {
      const swallow = (event: Event) => event.stopPropagation();
      window.addEventListener("pointerup", swallow, { capture: true, once: true });
    });
    await page.mouse.up();
    await goToBroadcasts(page, false);
    await expect(popup).toBeVisible();
    // Moving with no button pressed changes nothing, even over the corner: small steps left would
    // keep the pointer on it while a stuck resize grew the pop-up toward it.
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.move(grip.x + grip.width / 2 - 200, grip.y + grip.height / 2, { steps: 40 });
    const after = await box(popup);
    expect(Math.round(after.width)).toBe(Math.round(start.width));
    expect(Math.round(after.x)).toBe(Math.round(start.x));
  });

  test("a drag held while the pop-up hides does not continue later", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    const start = await box(popup);
    const grip = await box(page.getByTestId("player-popup-handle"));
    await page.mouse.move(grip.x + 20, grip.y + grip.height / 2);
    await page.mouse.down();
    await popup.getByRole("button", { name: "Expand player" }).evaluate((button) => {
      (button as HTMLButtonElement).click();
    });
    await expect(popup).toBeHidden();
    await page.mouse.up();
    await goToBroadcasts(page, false);
    await expect(popup).toBeVisible();
    await page.mouse.move(100, 100, { steps: 8 });
    const after = await box(popup);
    expect(Math.round(after.x)).toBe(Math.round(start.x));
    expect(Math.round(after.y)).toBe(Math.round(start.y));
  });

  test("a move event with no button pressed ends a resize", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    const resize = page.locator('[data-resize="-1,-1"]');
    await expect(resize).toBeVisible();
    await resize.evaluate((element) => {
      element.addEventListener("pointerdown", (event) => {
        (window as Window & { pointer?: number }).pointer = (event as PointerEvent).pointerId;
      });
    });
    const grip = await box(resize);
    const x = grip.x + grip.width / 2;
    const y = grip.y + grip.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 100, y, { steps: 4 });
    const grown = Math.round((await box(popup)).width);
    // A release the handle never saw: the next move reports no button down.
    await resize.evaluate((element) => {
      const pointerId = (window as Window & { pointer?: number }).pointer ?? 1;
      const rect = element.getBoundingClientRect();
      element.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          pointerId,
          buttons: 0,
          clientX: rect.left - 200,
          clientY: rect.top,
        }),
      );
    });
    await page.mouse.move(x - 400, y, { steps: 4 });
    await page.mouse.up();
    expect(Math.round((await box(popup)).width)).toBe(grown);
  });
});

test.describe("pop-up resizing 360px", () => {
  test.use({ viewport: { width: 360, height: 760 } });

  test("stays inside the phone screen at its largest and smallest size", async ({ page }) => {
    await playOnPlayPage(page);
    await goToBroadcasts(page, true);
    const popup = page.getByRole("region", { name: "Pop-up player" });
    await dragResize(page, -1000, -1000);
    const large = await expectInside(page, popup);
    expect(Math.round(large.width)).toBe(336);
    expectRatio((await measure(page)).area);
    await dragResize(page, 1000, 1000);
    const small = await expectInside(page, popup);
    expect(Math.round(small.width)).toBe(280);
    expectRatio((await measure(page)).area);
    await expectNoHorizontalOverflow(page);
  });
});

/** Plays the placeholder stream as another one (an infohash) from the Play page. */
async function pickAnother(page: Page, selector = `ih:${ID}`) {
  await page.getByRole("textbox", { name: "Stream" }).fill(selector);
  // Enter, not the button: on a phone the open pop-ups can cover it.
  await page.getByRole("textbox", { name: "Stream" }).press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe("several streams", () => {
  for (const viewport of viewports) {
    const phone = viewport.width < 640;
    test(`opens as many pop-ups as asked at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const { manifests } = await playOnPlayPage(page);
      await page.route(/\/streams\/.*\.m3u8/, () => {
        // Held open on purpose.
      });
      await goToBroadcasts(page, phone);
      await page
        .getByRole("navigation", { name: phone ? "Tabs" : "Sections" })
        .getByRole("link", { name: /^Play/ })
        .click();
      const popups = page.getByTestId("player-popup").filter({ visible: true });
      const streams = [`ih:${ID}`, `cid:${ID.replace("0", "1")}`, `cid:${ID.replace("0", "2")}`];
      for (const [index, selector] of streams.entries()) {
        const dialog = await pickAnother(page, selector);
        await expectNoHorizontalOverflow(page);
        await dialog.getByRole("button", { name: /^Open another pop-up/ }).click();
        await expect(dialog).toBeHidden();
        await expect(popups).toHaveCount(index + 2);
        await expect(page).toHaveURL(/\/play/);
      }
      const boxes = [];
      for (const popup of await popups.all()) boxes.push(await expectInside(page, popup));
      // Each has a place of its own; with room for it they do not cover each other.
      expect(new Set(boxes.map(({ x, y }) => `${Math.round(x)},${Math.round(y)}`)).size).toBe(4);
      if (!phone) {
        // Nor the sidebar.
        const main = await box(page.locator("#main"));
        for (const rect of boxes) expect(rect.x).toBeGreaterThanOrEqual(main.x);
        for (const [index, a] of boxes.entries()) {
          for (const b of boxes.slice(index + 1)) {
            const apart =
              a.x + a.width <= b.x ||
              b.x + b.width <= a.x ||
              a.y + a.height <= b.y ||
              b.y + b.height <= a.y;
            expect(apart).toBe(true);
          }
        }
      }
      if (process.env.SCREENSHOTS) {
        await page.screenshot({ path: `test-results/screenshots/popups-${viewport.name}.png` });
      }
      // None was restarted, and closing one leaves the rest.
      expect(manifests).toEqual(["GET"]);
      await popups.last().getByRole("button", { name: "Close player" }).click();
      await expect(popups).toHaveCount(3);
      await expect(page.locator("video")).toHaveCount(3);
    });
  }

  test("opens in a new tab, which has a player of its own", async ({ page, context }) => {
    await context.route(/\/streams\/.*\.m3u8/, () => {
      // Held open on purpose.
    });
    await playOnPlayPage(page);
    await goToBroadcasts(page, false);
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("link", { name: /^Play/ })
      .click();
    const dialog = await pickAnother(page);
    const opened = context.waitForEvent("page");
    await dialog.getByRole("link", { name: /^Open in a new tab/ }).click();
    const tab = await opened;
    await expect(tab).toHaveURL(/\/watch/);
    await expect(tab.getByTestId("player-slot").getByTestId("player")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.locator("video")).toHaveCount(1);
    // Reloading it plays the stream again.
    await expect(tab).not.toHaveURL(/id=/);
    await tab.reload();
    await expect(tab.getByTestId("player-slot").getByTestId("player")).toBeVisible();
    // It pops out there like anywhere else.
    await tab.getByRole("button", { name: "Pop out player" }).click();
    await expect(tab.getByRole("region", { name: "Pop-up player" })).toBeVisible();

    // The pop-up here moves to a tab of its own.
    const moved = context.waitForEvent("page");
    await page
      .getByRole("region", { name: "Pop-up player" })
      .getByRole("link", { name: "Open in new tab" })
      .click();
    await expect((await moved).getByTestId("player")).toBeVisible();
    await expect(page.locator("video")).toHaveCount(0);
  });
});
