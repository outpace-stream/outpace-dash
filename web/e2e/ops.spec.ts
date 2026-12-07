import { expect, type Page, test } from "@playwright/test";

/** Layout checks for the operations pages (Support sources, Origin HLS, Engine, Settings). */

const viewports = [
  { name: "phone", width: 360, height: 760 },
  { name: "desktop", width: 1280, height: 800 },
];

const routes = ["/support", "/origin-hls", "/engine", "/settings"];

/** Same measurement as layout.spec.ts: no sideways scroll and every element inside the viewport. */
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

/** Waits until the page has settled (content or an error, no loading notice). */
async function waitForSettled(page: Page) {
  await expect(page.getByText(/^Loading /)).toHaveCount(0);
}

for (const viewport of viewports) {
  test.describe(`ops ${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const route of routes) {
      test(`an unreachable engine fits on ${route}`, async ({ page }) => {
        await page.goto(`${route}?engine=office`);
        await waitForSettled(page);
        await expect(page.getByRole("alert").first()).toContainText("could not reach");
        await expectNoHorizontalOverflow(page);
      });

      test(`the selected engine fits on ${route}`, async ({ page }) => {
        await page.goto(`${route}?engine=home`);
        await waitForSettled(page);
        await expectNoHorizontalOverflow(page);
      });
    }

    test("expanded settings fit", async ({ page }) => {
      await page.goto("/settings?engine=home");
      await waitForSettled(page);
      // Expand each row once: click only a collapsed row, then wait for it to report expanded,
      // so a slow render never turns a second click into a collapse.
      const toggles = page.locator("[data-property] button[aria-expanded]");
      await expect(toggles).not.toHaveCount(0);
      const count = await toggles.count();
      for (let index = 0; index < count; index++) {
        const toggle = toggles.nth(index);
        if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
      }
      const segments = page.locator('[data-property="stream.hls.window_segments"]');
      await expect(segments.locator("button[aria-expanded]")).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await expect(segments.locator("ol")).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });

    test("an engine without properties falls back to its summary", async ({ page }) => {
      await page.goto("/settings?engine=nas");
      await waitForSettled(page);
      await expect(page.getByText(/does not report runtime properties/)).toBeVisible();
      await expect(page.locator('[data-property="listen.http"]')).toBeVisible();
      await expectNoHorizontalOverflow(page);
    });
  });
}

test.describe("support actions", () => {
  test.use({ viewport: { width: 360, height: 760 } });

  test("stop asks for confirmation before posting", async ({ page }) => {
    const posts: string[] = [];
    // Answer the command here so the shared mock state stays untouched for other tests.
    await page.route("**/e/home/support/*/*", (route) => {
      posts.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 202, json: { running: false, epoch: 9 } });
    });
    await page.goto("/support?engine=home");
    const row = page.locator('[data-support="relay1"]');
    await row.getByRole("button", { name: "Stop", exact: true }).click();
    expect(posts).toEqual([]);
    await expectNoHorizontalOverflow(page);
    await row.getByRole("button", { name: "Stop relay1" }).click();
    await expect.poll(() => posts).toEqual(["/e/home/support/relay1/stop"]);
  });
});

test("ops screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  const dir = "test-results/screenshots";
  for (const theme of ["dark", "light"]) {
    await page.addInitScript((value) => {
      localStorage.setItem("outpace-dash:theme", value);
    }, theme);
    for (const route of routes) {
      const name = route.slice(1);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(`${route}?engine=home`);
      await expect(page.getByText(/^Loading /)).toHaveCount(0);
      await page.screenshot({
        path: `${dir}/ops-${name}-home-desktop-${theme}.png`,
        fullPage: true,
      });
      if (theme === "dark") {
        await page.setViewportSize({ width: 360, height: 760 });
        await page.goto(`${route}?engine=home`);
        await expect(page.getByText(/^Loading /)).toHaveCount(0);
        await page.screenshot({ path: `${dir}/ops-${name}-home-phone.png`, fullPage: true });
      }
    }
  }
});

/** Boxes of the elements matching `selector`, grouped into rows by their top edge. */
async function rowsOf(page: Page, selector: string) {
  const boxes = await page.locator(selector).evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect();
      return { top: Math.round(rect.top), height: Math.round(rect.height), left: rect.left };
    }),
  );
  const rows = new Map<number, { height: number; left: number }[]>();
  for (const box of boxes) rows.set(box.top, [...(rows.get(box.top) ?? []), box]);
  return [...rows.values()];
}

test.describe("engine layout", () => {
  for (const width of [1280, 1440, 1920]) {
    test(`even rows at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/engine?engine=home");
      await waitForSettled(page);
      await expect(page.getByTestId("engine-features")).toBeVisible();
      await expectNoHorizontalOverflow(page);

      // The stat tiles share one row with one height.
      const stats = await rowsOf(page, "[data-stat]");
      expect(stats).toHaveLength(1);
      expect(stats[0]).toHaveLength(6);
      expect(new Set(stats[0]?.map((tile) => tile.height)).size).toBe(1);

      // Cards in a grid row share its height, and every row is full (Features closes the last).
      const columns = width >= 1536 ? 3 : 2;
      const rows = await rowsOf(page, "[data-engine-grid] > *");
      expect(rows.length).toBeGreaterThan(1);
      for (const row of rows) {
        expect(new Set(row.map((card) => card.height)).size).toBe(1);
      }
      for (const row of rows.slice(0, -1)) expect(row).toHaveLength(columns);
      const grid = await page.locator("[data-engine-grid]").boundingBox();
      const last = page.locator("[data-engine-grid] > *").last();
      const lastBox = await last.boundingBox();
      expect(Math.round((lastBox?.x ?? 0) + (lastBox?.width ?? 0))).toBe(
        Math.round((grid?.x ?? 0) + (grid?.width ?? 0)),
      );
    });
  }

  test("network and peer cards are on the Engine page", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/engine?engine=home");
    await waitForSettled(page);
    for (const id of [
      "policy-card",
      "listen-card",
      "inbound-card",
      "port-mapping-card",
      "dht-card",
    ]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
  });

  test("engine screenshots", async ({ page }) => {
    test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
    for (const [width, height] of [
      [360, 760],
      [1280, 800],
      [1440, 900],
      [1920, 1080],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("/engine?engine=home");
      await waitForSettled(page);
      await page.screenshot({
        path: `test-results/screenshots/engine-${width}.png`,
        fullPage: true,
      });
    }
  });
});
