import { expect, type Page, test } from "@playwright/test";

import { mockEnginesLong } from "../src/mock/engines.ts";

const viewports = [
  { name: "phone", width: 360, height: 760 },
  { name: "desktop", width: 1280, height: 800 },
];

const routes = [
  "/overview",
  "/play",
  "/watch",
  "/search",
  "/lists",
  "/broadcasts",
  "/support",
  "/cast",
  "/engine",
  "/settings",
  "/settings?group=dashboard",
];

/**
 * The page must not scroll sideways. `overflow-x: hidden` on html/body would hide an overflow,
 * so it is lifted before measuring, and every element must also fit inside the viewport.
 */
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
 * On tablets and desktops the main area is the scroll container, so the document itself must
 * never be taller than the window. An absolutely positioned element (an `sr-only` label) whose
 * containing block is the page escapes the main area's clipping and would make it scroll.
 */
async function expectDocumentDoesNotScroll(page: Page) {
  const { scrollHeight, height } = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    height: window.innerHeight,
  }));
  expect(scrollHeight).toBeLessThanOrEqual(height);
}

/** Pages on the shared layout: see "Headed sections are panels" in AGENTS.md. */
const surfaceRoutes = [
  "/overview",
  "/broadcasts",
  "/watch",
  "/play",
  "/search",
  "/lists",
  "/cast",
  "/support",
  "/engine",
  "/settings",
  "/settings?group=dashboard",
];

/**
 * Boxes that break the layout rule. Only panels, controls, warnings, errors and media may have a
 * border on every side or a fill, and a panel never holds another panel.
 */
function boxes(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#main *")]
      .filter((element) => {
        if (
          element.closest(
            'button, a, input, select, textarea, video, [role="tablist"], [data-notice="warn"], [data-notice="bad"], [data-selected]',
          )
        ) {
          return false;
        }
        if (element.matches("[data-panel]")) {
          return element.parentElement?.closest("[data-panel]") != null;
        }
        const style = getComputedStyle(element);
        const framed = ["Top", "Right", "Bottom", "Left"].every(
          (side) =>
            Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0,
        );
        const { backgroundColor, backgroundImage } = style;
        const clear = /^(transparent|rgba\(0, 0, 0, 0\))$/.test(backgroundColor);
        // A sticky table header covers the rows under it with its panel's own colour.
        if (element.tagName === "THEAD" && style.position === "sticky") return false;
        const filled = !clear || backgroundImage !== "none";
        return (framed || filled) && element.getBoundingClientRect().height > 32;
      })
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`.slice(0, 120)),
  );
}

for (const viewport of viewports) {
  test.describe(`${viewport.name} ${viewport.width}px`, () => {
    for (const route of surfaceRoutes) {
      test(`content has one level of panels on ${route}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto(`${route}${route.includes("?") ? "&" : "?"}engine=home`);
        await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
        if (route === "/search") {
          await page.getByRole("searchbox").fill("synthetic");
          await page.getByRole("searchbox").press("Enter");
        }
        const main = page.locator("#main");
        await expect(
          main
            .getByRole("listitem")
            .or(main.getByRole("button", { name: "Watch", exact: true }))
            .or(main.getByRole("row").nth(1))
            .or(main.getByRole("link", { name: "Go to Play" }))
            .filter({ visible: true })
            .first(),
        ).toBeVisible();
        await expect(page.locator("#main [data-panel]")).not.toHaveCount(0);
        expect(await boxes(page)).toEqual([]);
      });
    }

    if (viewport.width >= 1280) {
      test("the stream detail's tabs hold no boxes", async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto("/overview?engine=home");
        for (const name of ["Viewers", "Peers", "Charts", "Pieces", "Log"]) {
          await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
          const panel = page.getByRole("tabpanel", { name: new RegExp(`^${name}`) });
          await expect(panel).toBeVisible();
          await expect(panel.getByText(/^Loading/)).toHaveCount(0);
          expect(await boxes(page)).toEqual([]);
        }
      });
    }

    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const route of routes) {
      test(`no horizontal scroll on ${route}`, async ({ page }) => {
        await page.goto(`${route}?engine=home`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(
          page.getByRole("button", { name: /^Engine: Home server,/ }).filter({ visible: true }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        if (viewport.name === "desktop") await expectDocumentDoesNotScroll(page);
      });
    }

    test("engine switcher menu fits", async ({ page }) => {
      await page.goto("/overview");
      await page
        .getByRole("button", { name: /^Engine:/ })
        .filter({ visible: true })
        .click();
      await expect(page.getByRole("menuitemradio", { name: /Office laptop/ })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.keyboard.press("Escape");
    });
  });
}

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const WATCH_ID = "0123456789abcdef0123456789abcdef01234567";

test.describe("now playing with a stream", () => {
  const sizes = [
    { width: 360, height: 760 },
    { width: 700, height: 900 },
    { width: 1280, height: 800 },
    { width: 2000, height: 1021 },
  ];
  for (const size of sizes) {
    test(`${size.width}px: one title, the video fills the free area, stats fit`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto(`/watch?engine=home&network=ace&id=cid:${WATCH_ID}`);
      const player = page.getByTestId("player");
      await expect(player).toBeVisible();
      // The title shows once: the player's one line, the only level-1 heading.
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await expect(page.getByTestId("watch-title")).toHaveText(/^Synthetic /);
      const stats = page.getByRole("region", { name: "Stream stats" });
      await expect(stats.getByText("Peers", { exact: true })).toBeVisible();
      await expect(stats.getByText("Behind live", { exact: true })).toBeVisible();
      // Stop stops playback here; the engine-wide kill stays in the pop-up's own button.
      await expect(player.getByRole("button", { name: "Stop playback" })).toBeVisible();
      await expectNoHorizontalOverflow(page);

      // The frame is the largest box of the video's ratio in the stage: it touches the stage
      // on two sides, so it is never boxed in on all four.
      const fit = await page.evaluate(() => {
        const frame = document.querySelector<HTMLElement>("[data-testid=player] .player-fit");
        const stage = frame?.parentElement;
        if (!frame || !stage) return null;
        const f = frame.getBoundingClientRect();
        const s = stage.getBoundingClientRect();
        return { fw: f.width, fh: f.height, sw: s.width, sh: s.height };
      });
      expect(fit).not.toBeNull();
      if (!fit) return;
      expect(fit.fw).toBeGreaterThan(0);
      expect(fit.fh).toBeGreaterThan(0);
      const fills = Math.abs(fit.fw - fit.sw) <= 1 || Math.abs(fit.fh - fit.sh) <= 1;
      expect(fills).toBe(true);
      expect(Math.abs(fit.fw / fit.fh - 16 / 9)).toBeLessThan(0.02);

      if (size.width >= 768) {
        await expectDocumentDoesNotScroll(page);
        // The stats strip stays on screen under the video.
        const box = await stats.boundingBox();
        expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(size.height);
      }
      if (size.width < 640) {
        // Full screen on a phone, with the stats inside it.
        expect(await player.boundingBox()).toEqual({ x: 0, y: 0, ...size });
        await expect(stats).toBeInViewport();
      }
    });
  }

  test("now playing screenshots", async ({ page }) => {
    test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
    const dir = "test-results/screenshots";
    for (const theme of ["dark", "light"]) {
      await page.addInitScript((value) => {
        localStorage.setItem("outpace-dash:theme", value);
      }, theme);
      for (const size of sizes) {
        await page.setViewportSize(size);
        await page.goto(`/watch?engine=home&network=ace&id=cid:${WATCH_ID}`);
        // The synthetic stream reaches "playing" after about 4.5 s.
        await expect(
          page.getByRole("region", { name: "Stream stats" }).getByText("Playing"),
        ).toBeVisible({ timeout: 10_000 });
        await page.screenshot({ path: `${dir}/watch-${size.width}-${theme}.png` });
        await page.getByTestId("player").getByRole("button", { name: "Stop playback" }).click();
      }
    }
  });
});

test.describe("skips behind live", () => {
  for (const width of [360, 1280]) {
    test(`${width}px: counted, explained when above zero, a dash on an older engine`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const open = async (engine: string, channel: RegExp) => {
        await page.goto(`/overview?engine=${engine}`);
        const list = page.getByRole(width < 1280 ? "list" : "table", { name: "Activity" });
        await list.getByRole("button", { name: channel }).click();
        return page.getByRole(width < 1280 ? "dialog" : "region", { name: "Stream detail" });
      };
      const value = (detail: ReturnType<Page["getByRole"]>) =>
        detail.getByText("Late skips", { exact: true }).locator("xpath=../dd");

      const slow = await open("home", /^Synthetic channel B/);
      await expect(value(slow)).toHaveText("4");
      await expect(slow.getByText(/jumped forward/)).toBeVisible();
      await expectNoHorizontalOverflow(page);

      const healthy = await open("home", /^Synthetic channel A/);
      await expect(value(healthy)).toHaveText("0");
      await expect(healthy.getByText(/jumped forward/)).toHaveCount(0);

      const old = await open("nas", /^Synthetic channel C/);
      await expect(value(old)).toHaveText("–");
    });
  }
});

test.describe("peers tab", () => {
  /** The table's own scroll container is a last resort: at desktop widths it must not scroll. */
  async function expectTableFits(page: Page) {
    const table = page.getByRole("table", { name: "Peers" });
    const fits = await table.evaluate((element) => {
      const box = element.parentElement as HTMLElement;
      return { scroll: box.scrollWidth, client: box.clientWidth };
    });
    expect(fits.scroll).toBeLessThanOrEqual(fits.client);
  }

  async function openPeers(page: Page, width: number) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/overview?engine=home");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await detail.getByRole("tab", { name: /Peers/ }).click();
    const table = detail.getByRole("table", { name: "Peers" });
    await expect(table.getByRole("row")).toHaveCount(7);
    return table;
  }

  test("desktop 1280px: sortable table fits, low-priority columns give way", async ({ page }) => {
    const table = await openPeers(page, 1280);
    await expectNoHorizontalOverflow(page);
    await expectTableFits(page);
    for (const name of ["Peer", "Origin", "Flags", "Has", "Delivery", "Down", "Up", "Downloaded"]) {
      await expect(table.getByRole("columnheader", { name, exact: true })).toBeVisible();
    }
    await expect(table.getByText("2 timeouts")).toHaveCount(1);
    await table.getByRole("button", { name: "Delivery" }).click();
    await expect(table.getByRole("row").nth(1)).toContainText("2.6s");
    await expect(table.getByRole("row").last()).not.toContainText(" ms");
    await table.getByRole("button", { name: "Peer" }).click();
    await expect(table.getByRole("columnheader", { name: "Peer" })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
  });

  test("desktop 1680px: every column shows and fits", async ({ page }) => {
    const table = await openPeers(page, 1680);
    await expectNoHorizontalOverflow(page);
    await expectTableFits(page);
    await expect(table.getByRole("columnheader")).toHaveCount(12);
    for (const header of await table.getByRole("columnheader").all()) {
      await expect(header).toBeVisible();
    }
  });

  test("phone 360px: a silent peer is flagged and slow peers sort first", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/overview?engine=home");
    await page
      .getByRole("list", { name: "Activity" })
      .getByRole("button", { name: /^Synthetic channel A/ })
      .click();
    const sheet = page.getByRole("dialog", { name: "Stream detail" });
    await sheet.getByRole("tab", { name: /Peers/ }).click();
    await sheet.getByLabel("Sort by").selectOption("delivery:desc");
    const first = sheet.getByRole("list", { name: "Peers" }).getByRole("listitem").first();
    await expect(first).toContainText("2 timeouts");
    await expect(first).toContainText("2.6s");
    await expectNoHorizontalOverflow(page);
  });

  test("phone 360px: peers are cards in the sheet", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/overview?engine=nas");
    await page
      .getByRole("list", { name: "Activity" })
      .getByRole("button", { name: /^Synthetic channel C/ })
      .click();
    const sheet = page.getByRole("dialog", { name: "Stream detail" });
    await sheet.getByRole("tab", { name: /Peers/ }).click();
    const cards = sheet.getByRole("list", { name: "Peers" });
    await expect(cards.getByRole("listitem")).toHaveCount(3);
    await expect(cards.getByText("hidden").first()).toBeVisible();
    await expect(sheet.getByRole("table", { name: "Peers" })).toBeHidden();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("pieces and log tabs", () => {
  /** Every tab trigger sits inside the viewport (the row wraps rather than scrolls). */
  async function expectTabsFit(page: Page, scope: ReturnType<Page["getByRole"]>) {
    const width = page.viewportSize()?.width ?? 0;
    for (const tab of await scope.getByRole("tab").all()) {
      await expect(tab).toBeVisible();
      const box = await tab.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    }
  }

  test("desktop 1280px: strip, legend and log fit", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/overview?engine=home");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await expectTabsFit(page, detail);
    await detail.getByRole("tab", { name: "Pieces" }).click();
    await expect(detail.getByTestId("piece-strip")).toBeVisible();
    await expect(detail.getByRole("list", { name: "Piece states" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await detail.getByRole("tab", { name: "Log" }).click();
    await expect(detail.getByRole("list", { name: "Stream log" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("phone 360px: tabs, strip and log fit in the sheet", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/overview?engine=home");
    await page
      .getByRole("list", { name: "Activity" })
      .getByRole("button", { name: /^Synthetic channel A/ })
      .click();
    const sheet = page.getByRole("dialog", { name: "Stream detail" });
    await expectTabsFit(page, sheet);
    await expectNoHorizontalOverflow(page);
    await sheet.getByRole("tab", { name: "Pieces" }).click();
    const strip = sheet.getByTestId("piece-strip");
    await expect(strip).toBeVisible();
    const box = await strip.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);
    await expectNoHorizontalOverflow(page);
    await sheet.getByRole("tab", { name: "Log" }).click();
    await expect(sheet.getByRole("list", { name: "Stream log" })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test("pieces and log screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  const dir = "test-results/screenshots";
  for (const theme of ["dark", "light"]) {
    await page.addInitScript((value) => {
      localStorage.setItem("outpace-dash:theme", value);
    }, theme);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/overview?engine=home");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await detail.getByRole("tab", { name: "Pieces" }).click();
    await expect(detail.getByTestId("piece-strip")).toBeVisible();
    await page.screenshot({ path: `${dir}/streams-desktop-pieces-${theme}.png`, fullPage: true });
    await detail.getByRole("tab", { name: "Log" }).click();
    await expect(detail.getByRole("list", { name: "Stream log" })).toBeVisible();
    await page.screenshot({ path: `${dir}/streams-desktop-log-${theme}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/overview?engine=home");
  await page
    .getByRole("list", { name: "Activity" })
    .getByRole("button", { name: /^Synthetic channel A/ })
    .click();
  const sheet = page.getByRole("dialog", { name: "Stream detail" });
  await sheet.getByRole("tab", { name: "Pieces" }).click();
  await expect(sheet.getByTestId("piece-strip")).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${dir}/streams-phone-pieces.png` });
  await sheet.getByRole("tab", { name: "Log" }).click();
  await expect(sheet.getByRole("list", { name: "Stream log" })).toBeVisible();
  await page.screenshot({ path: `${dir}/streams-phone-log.png` });
});

test.describe("phone navigation", () => {
  test.use({ viewport: { width: 360, height: 760 } });

  test("totals are a 2x2 grid and the More sheet fits", async ({ page }) => {
    await page.goto("/overview");
    const tiles = page.getByRole("region", { name: "Totals" }).locator("[data-total]:visible");
    await expect(tiles).toHaveCount(4);
    const boxes = await tiles.evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().top),
    );
    expect(new Set(boxes.map(Math.round)).size).toBe(2);

    await page.getByRole("button", { name: "More" }).click();
    const sheet = page.getByRole("dialog", { name: "More" });
    await expect(sheet.getByRole("link", { name: "Engine", exact: true })).toBeVisible();
    await page.waitForTimeout(600);
    await expectNoHorizontalOverflow(page);
    await sheet.getByRole("link", { name: "Cast devices" }).click();
    await expect(page).toHaveURL(/\/cast$/);
    await expect(sheet).toBeHidden();
  });

  test("keyboard reaches the tab bar with a visible focus ring", async ({ page }) => {
    await page.goto("/overview");
    const overviewTab = page.getByRole("navigation", { name: "Tabs" }).getByRole("link", {
      name: "Overview",
    });
    await expect(overviewTab).toHaveAttribute("aria-current", "page");
    // Tab from the top of the page until the Overview tab has focus.
    let reached = false;
    for (let presses = 0; presses < 30 && !reached; presses++) {
      await page.keyboard.press("Tab");
      reached = await overviewTab.evaluate((element) => element === document.activeElement);
    }
    expect(reached).toBe(true);
    const ring = await overviewTab.evaluate((element) => getComputedStyle(element).boxShadow);
    expect(ring).not.toBe("none");
  });

  test("long engine names and a config error fit", async ({ page }) => {
    await page.route("**/api/engines", (route) => route.fulfill({ json: mockEnginesLong }));
    await page.goto("/overview?engine=living-room-media-server-with-a-long-id");
    await expect(
      page
        .getByRole("button", {
          name: /^Engine: Living room media server with a remarkably long descriptive name,/,
        })
        .filter({ visible: true }),
    ).toBeVisible();
    // The Overview may add its own engine banners; this is the config-file one.
    await expect(
      page.getByRole("alert").filter({ hasText: "config file is invalid" }),
    ).toContainText("unterminated string");
    await expectNoHorizontalOverflow(page);
    await page
      .getByRole("button", { name: /^Engine:/ })
      .filter({ visible: true })
      .click();
    await expect(page.getByRole("menuitemradio", { name: /Second engine/ })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");
    await page.goto("/overview?engine=2");
    await expect(
      page.getByRole("button", { name: /^Engine: Second engine,/ }).filter({ visible: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\?engine=2$/);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("totals sit six across", async ({ page }) => {
    await page.goto("/overview");
    const tiles = page.getByRole("region", { name: "Totals" }).locator("[data-total]");
    // evaluateAll does not wait: before the lazy page renders it would see no tiles.
    await expect(tiles).toHaveCount(6);
    const tops = await tiles.evaluateAll((elements) =>
      elements.map((element) => Math.round(element.getBoundingClientRect().top)),
    );
    expect(tops).toHaveLength(6);
    expect(new Set(tops).size).toBe(1);
  });

  test("the sidebar shows the selected engine's live feed link", async ({ page }) => {
    await page.goto("/overview?engine=home");
    await expect(page.getByTestId("feed-status").first()).toHaveText("Live updates on");
    await page.goto("/overview?engine=office");
    await expect(page.getByTestId("feed-status").first()).toHaveText("Live updates off");
  });

  test("the sidebar's status labels show in full", async ({ page }) => {
    await page.goto("/overview");
    const sidebar = page.locator("aside");
    const feed = sidebar.getByTestId("feed-status");
    await expect(feed).toHaveText("Live updates on");
    const server = sidebar.getByTestId("server-status");
    await expect(server).toContainText("(v");
    // The longest state must fit too.
    await feed.evaluate((element) => {
      element.textContent = "Live updates reconnecting";
    });
    for (const label of [feed, server]) {
      const size = await label.evaluate((element) => ({
        scroll: element.scrollWidth,
        client: element.clientWidth,
      }));
      expect(size.scroll).toBeLessThanOrEqual(size.client);
    }
  });
});

test.describe("overview monitor", () => {
  for (const viewport of [...viewports, { name: "tablet", width: 1024, height: 768 }]) {
    test(`fits with live data at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto("/overview");
      const desktop = viewport.width >= 1280;
      const list = desktop
        ? page.getByRole("table", { name: "Activity" })
        : page.getByRole("list", { name: "Activity" });
      await expect(list).toBeVisible();
      await expect(list.getByText("28 (9)")).toBeVisible();
      await expect(page.locator('[data-total="download"]')).toContainText("MB/s");
      await expectNoHorizontalOverflow(page);
    });
  }

  test("phone: a card opens the stream sheet and the kill dialog fits", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/overview?engine=home");
    await page
      .getByRole("list", { name: "Activity" })
      .getByRole("button", { name: /^Synthetic channel B/ })
      .click();
    const sheet = page.getByRole("dialog", { name: "Stream detail" });
    await expect(sheet.getByText("Reconnects")).toBeVisible();
    await page.waitForTimeout(600);
    await expectNoHorizontalOverflow(page);
    await sheet.getByRole("tab", { name: /Viewers/ }).click();
    await expect(sheet.getByRole("list", { name: "Viewers" })).toContainText("192.168.1.44");
    await sheet.getByRole("button", { name: "Kill" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Kill Synthetic channel B");
    await page.waitForTimeout(300);
    await expectNoHorizontalOverflow(page);
  });

  test("desktop: keyboard selects rows and Kill sends DELETE after confirming", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const deletes: string[] = [];
    // Intercepted so the shared preview mock is never mutated.
    await page.route("**/e/**", (route) => {
      if (route.request().method() !== "DELETE") return route.fallback();
      deletes.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 204 });
    });
    await page.goto("/overview?engine=home");
    const table = page.getByRole("table", { name: "Activity" });
    const first = table.getByRole("button", { name: /^Synthetic channel A/ });
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await first.focus();
    await page.keyboard.press("ArrowDown");
    const second = table.getByRole("button", { name: /^Synthetic channel B/ });
    await expect(second).toBeFocused();
    await expect(second).toHaveAttribute("aria-pressed", "true");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await expect(detail.getByRole("heading", { level: 2 })).toContainText("Synthetic channel B");
    await expect(detail).toContainText("saved copy");

    // A click anywhere on a row selects it; row actions do not.
    // Real mouse clicks at a cell's position: the row's stretched select button takes them.
    const clickCell = async (text: string) => {
      const box = await table.getByText(text).boundingBox();
      if (!box) throw new Error(`no cell ${text}`);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    };
    await clickCell("28 (9)");
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await clickCell("6 (2)");
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await expect(detail).toContainText("Live window");
    await table.getByRole("button", { name: "Kill Synthetic channel B" }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Kill stream" }).click();
    await expect(dialog).toBeHidden();
    // Kill did not change the selection (the mock still lists the stream).
    await expect(second).toHaveAttribute("aria-pressed", "true");
    expect(deletes).toEqual(["/e/home/streams/ace/ih%3A0123456789abcdef0123456789abcdef01234567"]);
  });
});

test.describe("desktop shell", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the main area scrolls a long page while the sidebar stays in view", async ({ page }) => {
    await page.goto("/engine?engine=home");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Make sure the page is taller than the viewport, then scroll the main area to the bottom.
    const scrolled = await page.evaluate(() => {
      const main = document.getElementById("main") as HTMLElement;
      const filler = document.createElement("div");
      // The main area is a flex column: keep the filler from shrinking to fit.
      filler.style.flex = "none";
      filler.style.height = "3000px";
      main.append(filler);
      main.scrollTop = main.scrollHeight;
      return { main: main.scrollTop, window: window.scrollY };
    });
    expect(scrolled.main).toBeGreaterThan(1000);
    expect(scrolled.window).toBe(0);
    const box = await page
      .locator("aside")
      .first()
      .evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: window.innerHeight };
      });
    expect(Math.round(box.top)).toBe(0);
    expect(Math.round(box.bottom)).toBe(box.height);
  });

  test("totals draw sparklines from recent polls", async ({ page }) => {
    await page.goto("/overview?engine=home");
    // Two polls (3 s apart) give the first line.
    await expect(page.locator('[data-total="download"] svg[data-sparkline]')).toBeVisible({
      timeout: 10_000,
    });
  });
});

test.describe("overview page fits the viewport", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  /** Vertical scroll metrics of the document, the main area and an element. */
  async function scrollOf(page: Page, selector?: string) {
    return page.evaluate((target) => {
      const doc = document.scrollingElement as HTMLElement;
      const main = document.getElementById("main") as HTMLElement;
      const element = target ? (document.querySelector(target) as HTMLElement | null) : null;
      return {
        doc: { scroll: doc.scrollHeight, client: window.innerHeight, top: doc.scrollTop },
        main: { scroll: main.scrollHeight, client: main.clientHeight, top: main.scrollTop },
        element: element
          ? { scroll: element.scrollHeight, client: element.clientHeight, top: element.scrollTop }
          : null,
      };
    }, selector);
  }

  test("1280x800: table and detail tabs show without page scrolling", async ({ page }) => {
    await page.goto("/overview");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await expect(page.getByRole("table", { name: "Activity" }).getByRole("row")).not.toHaveCount(0);
    await expect(detail.getByRole("tab", { name: "Overview" })).toBeVisible();
    const metrics = await scrollOf(page);
    expect(metrics.doc.scroll).toBeLessThanOrEqual(metrics.doc.client);
    expect(metrics.main.scroll).toBeLessThanOrEqual(metrics.main.client);
    const tabs = await detail.getByRole("tablist").boundingBox();
    expect((tabs?.y ?? Infinity) + (tabs?.height ?? 0)).toBeLessThanOrEqual(800);
    await expectNoHorizontalOverflow(page);
  });

  test("the detail tab scrolls inside its panel", async ({ page }) => {
    await page.goto("/overview?engine=home");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await detail.getByRole("tab", { name: "Log" }).click();
    await expect(
      detail.getByRole("list", { name: "Stream log" }).getByRole("listitem"),
    ).not.toHaveCount(0);
    const panel = detail.getByRole("tabpanel");
    await panel.evaluate((element) => element.setAttribute("data-e2e", "panel"));
    const before = await scrollOf(page, '[data-e2e="panel"]');
    expect(before.element?.scroll).toBeGreaterThan(before.element?.client ?? Infinity);
    // Keyboard users scroll the focused panel.
    await panel.focus();
    await page.keyboard.press("End");
    await expect
      .poll(async () => (await scrollOf(page, '[data-e2e="panel"]')).element?.top)
      .toBeGreaterThan(0);
    const after = await scrollOf(page, '[data-e2e="panel"]');
    expect(after.main.top).toBe(0);
    expect(after.doc.top).toBe(0);
    expect(after.main.scroll).toBeLessThanOrEqual(after.main.client);
  });

  test("the table pane is about 2/5 of the viewport tall and scrolls its rows", async ({
    page,
  }) => {
    // Twenty streams, so the rows overflow the pane.
    const streams = Array.from({ length: 20 }, (_, index) => ({
      network: "ace",
      id: `cid:${String(index).padStart(40, "0")}`,
      clients: index,
      viewers: [],
    }));
    // No event feed: its snapshots would replace the routed list with the mock's three streams.
    await page.route("**/api/events", (route) => route.abort());
    await page.route("**/e/home/streams", (route) => route.fulfill({ json: { streams } }));
    await page.route("**/e/home/broadcasts", (route) =>
      route.fulfill({ json: { broadcasts: [] } }),
    );
    await page.goto("/overview?engine=home");
    const pane = page.getByRole("region", { name: "Activity table" });
    await expect(pane.getByRole("row")).toHaveCount(21);
    const box = await pane.boundingBox();
    // 40% of 800px, inside the pane's 1px border.
    expect(Math.abs((box?.height ?? 0) - 318)).toBeLessThanOrEqual(4);
    await pane.evaluate((element) => element.setAttribute("data-e2e", "pane"));
    await expect
      .poll(async () => {
        const { element } = await scrollOf(page, '[data-e2e="pane"]');
        return (element?.scroll ?? 0) - (element?.client ?? Infinity);
      })
      .toBeGreaterThan(0);
    await expect(pane.getByRole("row")).toHaveCount(21);
    await pane.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    expect((await scrollOf(page, '[data-e2e="pane"]')).element?.top).toBeGreaterThan(0);
    // The header row stays in view while the rows scroll under it.
    const header = await pane.getByRole("columnheader", { name: /Name/ }).boundingBox();
    expect(header?.y ?? 0).toBeGreaterThanOrEqual((box?.y ?? 0) - 1);
    const after = await scrollOf(page);
    expect(after.main.scroll).toBeLessThanOrEqual(after.main.client);
    expect(after.doc.scroll).toBeLessThanOrEqual(after.doc.client);
  });

  test("the pane keeps its height with few rows", async ({ page }) => {
    await page.goto("/overview?engine=home");
    const pane = page.getByRole("region", { name: "Activity table" });
    // Four played streams and three active broadcasts.
    await expect(pane.getByRole("row")).toHaveCount(8);
    const box = await pane.boundingBox();
    expect(Math.abs((box?.height ?? 0) - 318)).toBeLessThanOrEqual(4);
  });

  for (const size of [
    { width: 1280, height: 600 },
    { width: 1440, height: 500 },
  ]) {
    test(`${size.width}x${size.height}: no page scroll and the detail tabs show`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto("/overview");
      const detail = page.getByRole("region", { name: "Stream detail" });
      await expect(detail.getByRole("tab", { name: "Overview" })).toBeVisible();
      const metrics = await scrollOf(page);
      expect(metrics.doc.scroll).toBeLessThanOrEqual(metrics.doc.client);
      expect(metrics.main.scroll).toBeLessThanOrEqual(metrics.main.client);
      const tabs = await detail.getByRole("tablist").boundingBox();
      expect((tabs?.y ?? Infinity) + (tabs?.height ?? 0)).toBeLessThanOrEqual(size.height);
    });
  }

  test("the peers table scrolls under its header inside the tab", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto("/overview?engine=home");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await detail.getByRole("tab", { name: /Peers/ }).click();
    const table = detail.getByRole("table", { name: "Peers" });
    await expect(table.getByRole("row")).toHaveCount(7);
    const wrapper = await table.evaluate((element) => {
      const box = element.parentElement as HTMLElement;
      box.scrollTop = box.scrollHeight;
      return {
        scroll: box.scrollHeight,
        client: box.clientHeight,
        top: box.scrollTop,
        y: box.getBoundingClientRect().top,
      };
    });
    expect(wrapper.scroll).toBeGreaterThan(wrapper.client);
    expect(wrapper.top).toBeGreaterThan(0);
    const header = await table.getByRole("columnheader", { name: "Peer" }).boundingBox();
    expect(header?.y ?? 0).toBeGreaterThanOrEqual(wrapper.y - 1);
    await expectNoHorizontalOverflow(page);
  });

  test("phone 360px: the sheet has one scroller, its tab content", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto("/overview?engine=home");
    await page
      .getByRole("list", { name: "Activity" })
      .getByRole("button", { name: /^Synthetic channel A/ })
      .click();
    const sheet = page.getByRole("dialog", { name: "Stream detail" });
    const panel = sheet.getByRole("tabpanel");
    await expect(panel).toBeVisible();
    const sizes = await sheet.evaluate((element) => {
      const tabpanel = element.querySelector('[role="tabpanel"]') as HTMLElement;
      return {
        sheet: { scroll: element.scrollHeight, client: element.clientHeight },
        panel: { scroll: tabpanel.scrollHeight, client: tabpanel.clientHeight },
      };
    });
    expect(sizes.sheet.scroll).toBeLessThanOrEqual(sizes.sheet.client);
    expect(sizes.panel.scroll).toBeGreaterThan(sizes.panel.client);
    await expect(sheet.getByRole("button", { name: /Kill/ })).toBeInViewport();
    await expectNoHorizontalOverflow(page);
  });
});

test("screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  const dir = "test-results/screenshots";
  for (const theme of ["dark", "light"]) {
    await page.addInitScript((value) => {
      localStorage.setItem("outpace-dash:theme", value);
    }, theme);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/overview");
    await expect(
      page.getByRole("button", { name: /^Engine: Home server,/ }).filter({ visible: true }),
    ).toBeVisible();
    await expect(page.getByRole("table", { name: "Activity" }).getByText("28 (9)")).toBeVisible();
    await page.waitForTimeout(10_000);
    await page.screenshot({ path: `${dir}/overview-desktop-${theme}.png`, fullPage: true });
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/overview");
    await expect(page.getByRole("list", { name: "Activity" }).getByText("28 (9)")).toBeVisible();
    await page.screenshot({ path: `${dir}/overview-phone-${theme}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/overview?engine=home");
  await page
    .getByRole("table", { name: "Activity" })
    .getByRole("button", { name: /^my-channel/ })
    .click();
  await expect(page.getByRole("region", { name: "Broadcast detail" })).toBeVisible();
  await page.screenshot({ path: `${dir}/overview-desktop-broadcast.png`, fullPage: true });
  await page.setViewportSize({ width: 360, height: 760 });
  await page
    .getByRole("list", { name: "Activity" })
    .getByRole("button", { name: /^my-channel/ })
    .click();
  await expect(page.getByRole("dialog", { name: "Broadcast detail" })).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${dir}/overview-phone-broadcast.png` });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/overview?engine=nas");
  await expect(page.getByTestId("stream-failure")).toBeVisible();
  await page.screenshot({ path: `${dir}/overview-desktop-fallback.png`, fullPage: true });
  await page
    .getByRole("region", { name: "Stream detail" })
    .getByRole("tab", { name: /Viewers/ })
    .click();
  await page.screenshot({ path: `${dir}/streams-desktop-viewers.png`, fullPage: true });
  await page.goto("/overview?engine=home");
  await page
    .getByRole("region", { name: "Stream detail" })
    .getByRole("tab", { name: /Peers/ })
    .click();
  await expect(page.getByRole("table", { name: "Peers" })).toBeVisible();
  await page.screenshot({ path: `${dir}/streams-desktop-peers.png`, fullPage: true });
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/overview?engine=home");
  await page
    .getByRole("list", { name: "Activity" })
    .getByRole("button", { name: /^Synthetic channel A/ })
    .click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${dir}/streams-phone-sheet.png` });
  await page
    .getByRole("dialog", { name: "Stream detail" })
    .getByRole("tab", { name: /Peers/ })
    .click();
  await expect(page.getByRole("list", { name: "Peers" })).toBeVisible();
  await page.screenshot({ path: `${dir}/streams-phone-peers.png` });
  await page
    .getByRole("dialog", { name: "Stream detail" })
    .getByRole("tab", { name: "Overview" })
    .click();
  await page
    .getByRole("dialog", { name: "Stream detail" })
    .getByRole("button", { name: "Kill" })
    .click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${dir}/streams-phone-kill.png` });
});

test.describe("broadcasts", () => {
  for (const viewport of viewports) {
    test.describe(`${viewport.name} ${viewport.width}px`, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height } });
      const phone = viewport.width < 768;

      test("list, dialogs and other engines' states fit", async ({ page }) => {
        await page.goto("/broadcasts?engine=home");
        const list = phone
          ? page.getByRole("list", { name: "Broadcasts" })
          : page.getByRole("table", { name: "Broadcasts" });
        await expect(list).toBeVisible();
        await expect(list.getByText("my-channel", { exact: true })).toBeVisible();
        await expectNoHorizontalOverflow(page);
        if (phone) {
          await page.getByLabel("Sort by").selectOption("peers:desc");
        } else {
          await list.getByRole("button", { name: "Peers", exact: true }).click();
        }
        await expect(list.locator("[data-broadcast]").first()).toHaveAttribute(
          "data-broadcast",
          "my-channel",
        );
        await expectNoHorizontalOverflow(page);

        await page.getByRole("button", { name: "Ingest URLs" }).click();
        await expect(page.getByRole("dialog", { name: "Ingest URLs" })).toBeVisible();
        await page.waitForTimeout(300);
        await expectNoHorizontalOverflow(page);
        await page.keyboard.press("Escape");

        await page.getByRole("button", { name: "New broadcast" }).click();
        const create = page.getByRole("dialog", { name: "New broadcast" });
        await create.getByLabel("Attach an HTTP pull source").check();
        await create.getByText("Timeouts and retries").click();
        await page.waitForTimeout(300);
        await expectNoHorizontalOverflow(page);
        await page.keyboard.press("Escape");

        await page.getByRole("button", { name: "Actions for my-channel" }).first().click();
        await page.getByRole("menuitem", { name: "Key name" }).click();
        const keyName = page.getByRole("dialog", { name: "Key name: my-channel" });
        await expect(keyName.getByText("8 DHT nodes")).toBeVisible();
        await page.waitForTimeout(300);
        await expectNoHorizontalOverflow(page);
        await page.keyboard.press("Escape");

        await page
          .getByRole("button", { name: "3 peers on my-channel. Show peers" })
          .filter({ visible: true })
          .click();
        const peers = page.getByRole("dialog", { name: "Peers: my-channel" });
        const served = peers.getByRole(viewport.width < 640 ? "list" : "table", {
          name: "Served peers",
        });
        await expect(served).toBeVisible();
        await expect(served.getByText("203.0.113.24")).toBeVisible();
        if (viewport.width < 640) {
          await peers.getByLabel("Sort by").selectOption("connected:asc");
          await expect(served.getByRole("listitem").first()).toContainText("hidden");
        } else {
          await served.getByRole("button", { name: "Connected" }).click();
          await expect(served.getByRole("row").nth(1)).toContainText("203.0.113.24");
        }
        await page.waitForTimeout(300);
        await expectNoHorizontalOverflow(page);
        await page.keyboard.press("Escape");

        await page.goto("/broadcasts?engine=nas");
        await expect(page.getByTestId("broadcasts-disabled")).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await page.goto("/broadcasts?engine=office");
        await expect(page.getByTestId("broadcasts-unreachable")).toBeVisible();
        await expectNoHorizontalOverflow(page);
      });
    });
  }
});

test("broadcast screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  const dir = "test-results/screenshots";
  await page.addInitScript(() => localStorage.setItem("outpace-dash:theme", "dark"));
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const name = viewport.name;
    await page.goto("/broadcasts?engine=home");
    await expect(page.locator("text=my-channel >> visible=true").first()).toBeVisible();
    await page.screenshot({ path: `${dir}/broadcasts-${name}.png`, fullPage: true });
    await page.goto("/broadcasts?engine=nas");
    await expect(page.getByTestId("broadcasts-disabled")).toBeVisible();
    await page.screenshot({ path: `${dir}/broadcasts-nas-${name}.png`, fullPage: true });
    await page.goto("/broadcasts?engine=home");
    await page.getByRole("button", { name: "Ingest URLs" }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/broadcasts-ingest-${name}.png` });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "New broadcast" }).click();
    await page.getByRole("textbox", { name: "Name" }).fill("bad name");
    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/broadcasts-create-${name}.png` });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Actions for studio.test_2" }).first().click();
    await page.getByRole("menuitem", { name: "Register in catalog" }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/broadcasts-register-${name}.png` });
    await page.keyboard.press("Escape");
    if (viewport.width < 768) {
      await page.getByRole("button", { name: "Actions for synthetic-origin" }).first().click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
    } else {
      await page.getByRole("button", { name: "Delete synthetic-origin" }).click();
    }
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/broadcasts-delete-${name}.png` });
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: "3 peers on my-channel. Show peers" })
      .filter({ visible: true })
      .click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/broadcasts-peers-${name}.png` });
    await page.keyboard.press("Escape");
  }
});

test("phone list import and downloaded playlist use the selected engine", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  let added = false;
  const id = "0123456789abcdef";
  const cid = "0123456789abcdef0123456789abcdef01234567";
  await page.route("**/e/nas/lists", (route) => {
    const item = { id, name: "Local", channels: 1, unsupported: 0, remote: false, failed: false };
    if (route.request().method() === "POST") {
      added = route.request().postDataJSON().content === cid;
      return route.fulfill({ json: item });
    }
    return route.fulfill({ json: added ? [item] : [] });
  });
  await page.route("**/e/nas/**channels", (route) =>
    route.fulfill({ json: [{ name: "A", network: "ace", id: cid, group: "B" }] }),
  );
  // As the engine does: links start with the address the dashboard asks for.
  await page.route("**/e/nas/**playlist.m3u*", (route) => {
    const base = new URL(route.request().url()).searchParams.get("base_url");
    return route.fulfill({ body: `#EXTM3U\n#EXTINF:-1,A\n${base}/streams/ace/${cid}\n` });
  });
  await page.goto("/lists?engine=nas");
  await page.getByText("Add list", { exact: true }).click();
  await expectNoHorizontalOverflow(page);
  await page.getByLabel("List name").fill("Local");
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "local.txt", mimeType: "text/plain", buffer: Buffer.from(cid) });
  await page.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("button", { name: "Watch", exact: true })).toBeEnabled();
  await expectNoHorizontalOverflow(page);
  const event = page.waitForEvent("download");
  await page.getByText("Download M3U").click();
  const stream = await (await event).createReadStream();
  let text = "";
  for await (const chunk of stream) text += chunk;
  expect(text).toContain(`${new URL(page.url()).origin}/e/nas/streams/ace/${cid}`);
});

test("the address setting opens from the engine switcher and changes the M3U link", async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    { name: "outpace-dash-mock-addresses", value: crypto.randomUUID(), url: baseURL },
  ]);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/lists?engine=home");
  await page.getByRole("button", { name: /Change engine$/ }).click();
  await page.getByRole("menuitem", { name: /^Address in links/ }).click();
  await expectNoHorizontalOverflow(page);
  await page.getByRole("button", { name: /Add or remove addresses/ }).click();
  const dialog = page.getByRole("dialog", { name: "Saved addresses" });
  await dialog.getByLabel("Name").fill("Office");
  await dialog.getByLabel("Address", { exact: true }).fill("https://tv.example.com/outpace/");
  await dialog.getByRole("button", { name: "Save and use" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: "Copy M3U URL" })).toHaveAttribute(
    "title",
    /^https:\/\/tv\.example\.com\/outpace\/playlist\.m3u/,
  );
});
