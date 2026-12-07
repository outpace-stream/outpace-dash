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

/** The engine grid's cells: its children, or the children of one shown as `display: contents`. */
async function engineGridRows(page: Page) {
  const boxes = await page.locator("[data-engine-grid]").evaluate((grid) =>
    [...grid.children]
      .flatMap((child) =>
        getComputedStyle(child).display === "contents" ? [...child.children] : [child],
      )
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return {
          top: Math.round(rect.top),
          height: Math.round(rect.height),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        };
      }),
  );
  const rows = new Map<number, typeof boxes>();
  for (const box of boxes) rows.set(box.top, [...(rows.get(box.top) ?? []), box]);
  return [...rows.values()];
}

/**
 * Every row of the engine grid runs from its left edge to its right edge with cards of one
 * height, so no row holds a lone card beside an empty column.
 */
async function expectEvenEngineGrid(page: Page) {
  await expectNoHorizontalOverflow(page);
  const grid = await page.locator("[data-engine-grid]").boundingBox();
  const left = Math.round(grid?.x ?? 0);
  const right = Math.round((grid?.x ?? 0) + (grid?.width ?? 0));
  const rows = await engineGridRows(page);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    expect(new Set(row.map((card) => card.height)).size).toBe(1);
    expect(Math.min(...row.map((card) => card.left))).toBe(left);
    expect(Math.max(...row.map((card) => card.right))).toBe(right);
  }
  return rows;
}

/** `/api/engines` from the mock, with direct video on for `home`. */
async function routeDirectVideo(page: Page) {
  await page.route("**/api/engines", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const engine of body.engines) if (engine.id === "home") engine.direct_video = true;
    await route.fulfill({ response, json: body });
  });
}

test.describe("engine layout", () => {
  for (const width of [1280, 1440, 1920]) {
    test(`even rows at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/engine?engine=home");
      await waitForSettled(page);
      await expect(page.getByTestId("engine-features")).toBeVisible();

      // The stat tiles share one row with one height.
      const stats = await rowsOf(page, "[data-stat]");
      expect(stats).toHaveLength(1);
      expect(stats[0]).toHaveLength(6);
      expect(new Set(stats[0]?.map((tile) => tile.height)).size).toBe(1);

      const rows = await expectEvenEngineGrid(page);
      expect(rows.length).toBeGreaterThan(1);
      // Every row but the last is full of single cards; Features closes the last.
      const columns = width >= 1536 ? 3 : 2;
      for (const row of rows.slice(0, -1)) expect(row).toHaveLength(columns);
    });

    test(`even rows for an unreachable engine at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/engine?engine=office");
      await waitForSettled(page);
      await expect(page.getByTestId("engine-overview")).toBeVisible();
      // The engine summary says it once; the policy card would only repeat it.
      await expect(page.getByText(/could not reach this engine/)).toHaveCount(1);
      await expect(page.getByTestId("policy-card")).toHaveCount(0);
      await expectEvenEngineGrid(page);
    });

    test(`even rows for an older engine at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/engine?engine=nas");
      await waitForSettled(page);
      await expect(page.getByTestId("engine-features")).toBeVisible();
      // The notice-only cards share one cell instead of each stretching beside a full card.
      const stack = page
        .locator("[data-engine-stack]")
        .filter({ has: page.getByTestId("dht-card") });
      for (const id of ["inbound-card", "port-mapping-card", "dht-card"]) {
        await expect(stack.getByTestId(id)).toBeVisible();
      }
      await expectEvenEngineGrid(page);
    });

    test(`even rows with direct video at ${width}px`, async ({ page }) => {
      await routeDirectVideo(page);
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/engine?engine=home");
      await waitForSettled(page);
      await expect(page.getByTestId("engine-direct-video")).toBeVisible();
      await expect(page.getByTestId("engine-features")).toBeVisible();
      await expectEvenEngineGrid(page);
    });

    test(`even rows with direct video on an engine without a summary at ${width}px`, async ({
      page,
    }) => {
      await routeDirectVideo(page);
      await page.route("**/e/home/engine", (route) =>
        route.fulfill({ status: 404, contentType: "text/plain", body: "not found" }),
      );
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/engine?engine=home");
      await waitForSettled(page);
      await expect(page.getByTestId("engine-direct-video")).toBeVisible();
      await expect(page.getByText(/does not report a summary/)).toBeVisible();
      await expectEvenEngineGrid(page);
    });

    test(`even rows while the summary loads at ${width}px`, async ({ page }) => {
      // Never answered, so the summary stays loading.
      await page.route("**/e/home/engine", () => {});
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/engine?engine=home");
      await expect(page.getByText("Loading engine summary…")).toBeVisible();
      await expect(page.getByText("Loading policy…")).toHaveCount(0);
      await expectEvenEngineGrid(page);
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
