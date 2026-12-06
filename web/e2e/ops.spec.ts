import { expect, type Page, test } from "@playwright/test";

/** Layout checks for the operations pages (Support sources, Origin HLS, Network, Engine). */

const viewports = [
  { name: "phone", width: 360, height: 760 },
  { name: "desktop", width: 1280, height: 800 },
];

const routes = ["/support", "/origin-hls", "/network", "/engine"];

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

/** Waits until every engine group has settled (content or an error, no loading notice). */
async function waitForGroups(page: Page) {
  await expect(page.locator("[data-engine-group]")).toHaveCount(3);
  await expect(page.getByText(/^Loading /)).toHaveCount(0);
}

for (const viewport of viewports) {
  test.describe(`ops ${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const route of routes) {
      test(`all engines fit on ${route}`, async ({ page }) => {
        await page.goto(route);
        await waitForGroups(page);
        await expect(
          page.locator('[data-engine-group="office"]').getByRole("alert").first(),
        ).toContainText("could not reach");
        await expectNoHorizontalOverflow(page);
      });

      test(`single engine fits on ${route}`, async ({ page }) => {
        await page.goto(`${route}?engine=home`);
        await expect(page.getByText(/^Loading /)).toHaveCount(0);
        await expect(page.locator("[data-engine-group]")).toHaveCount(0);
        await expectNoHorizontalOverflow(page);
      });
    }

    test("network config sections expand without overflow", async ({ page }) => {
      await page.goto("/engine?engine=home");
      for (const summary of await page.locator("summary").all()) await summary.click();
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
      localStorage.setItem("outpace-dash:engine", "all");
    }, theme);
    for (const route of routes) {
      const name = route.slice(1);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(route);
      await waitForGroups(page);
      await page.screenshot({
        path: `${dir}/ops-${name}-all-desktop-${theme}.png`,
        fullPage: true,
      });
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
