import { expect, type Locator, type Page, test } from "@playwright/test";

/** Same check as layout.spec.ts: nothing may reach past the viewport's right edge. */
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

async function samples(page: Page): Promise<number> {
  return Number(await page.locator("[data-samples]").first().getAttribute("data-samples"));
}

test.describe("live updates", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("an engine on the feed is not polled", async ({ page }) => {
    const polled: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (/^\/e\/home\/streams(\/|$)/.test(path)) polled.push(path);
    });
    await page.goto("/overview?engine=home");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await detail.getByRole("tab", { name: "Charts" }).click();
    // The mock feed sends detail every second: once samples flow the monitor is on the feed.
    await expect.poll(() => samples(page), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
    await expect(detail).toContainText("live from the event feed");
    // The feed reports how each stream is watched.
    await expect(
      page
        .getByRole("table", { name: "Activity" })
        .locator("tr", { hasText: "Synthetic channel A" }),
    ).toContainText("ts");
    const before = polled.length;
    await page.waitForTimeout(4_000);
    expect(polled.slice(before)).toEqual([]);
  });

  test("an idle engine (identical snapshots) is not polled either", async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: "outpace-dash-mock-feed", value: "idle", url: baseURL }]);
    const polled: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (/^\/e\/home\/(streams|engine)$/.test(path)) polled.push(path);
    });
    await page.goto("/overview?engine=home");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await detail.getByRole("tab", { name: "Charts" }).click();
    await expect(detail).toContainText("live from the event feed", { timeout: 10_000 });
    // Past the 3.5 s live timeout: repeats the feed client drops must still count as live.
    const before = polled.length;
    await page.waitForTimeout(6_000);
    expect(polled.slice(before)).toEqual([]);
    await expect(detail).toContainText("live from the event feed");
  });

  test("the polled engine keeps polling", async ({ page }) => {
    const polled: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (/^\/e\/nas\/streams$/.test(path)) polled.push(path);
    });
    await page.goto("/overview?engine=nas");
    await expect.poll(() => polled.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  });
});

for (const viewport of [
  { name: "phone", width: 360, height: 760 },
  { name: "desktop", width: 1280, height: 900 },
]) {
  test.describe(`charts tab ${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("draws the selected stream's history and keeps it across tabs", async ({ page }) => {
      await page.goto("/overview?engine=home");
      let scope: Locator;
      if (viewport.width >= 1280) {
        scope = page.getByRole("region", { name: "Stream detail" });
      } else {
        await page
          .getByRole("list", { name: "Activity" })
          .getByRole("button", { name: /^Synthetic channel A/ })
          .click();
        scope = page.getByRole("dialog", { name: "Stream detail" });
      }
      await scope.getByRole("tab", { name: "Charts" }).click();
      await expect(scope.locator("[data-chart]")).toHaveCount(4);
      await expect.poll(() => samples(page), { timeout: 10_000 }).toBeGreaterThanOrEqual(3);
      // Each panel draws its lines and states latest, min and max as text.
      await expect(scope.locator('[data-chart="transfer"] .recharts-line').first()).toBeVisible();
      await expect(scope.locator('[data-chart="transfer"] [data-series="down"]')).toContainText(
        "Mb/s",
      );
      await expect(scope.locator('[data-chart="peers"] [data-series="peers"]')).toContainText("28");
      // The text summary is the accessible view: the plots take no keyboard focus.
      await expect(scope.locator('[data-chart] [tabindex]:not([tabindex="-1"])')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);

      // Switching tabs does not lose the history.
      const kept = await samples(page);
      await scope.getByRole("tab", { name: "Overview" }).click();
      await page.waitForTimeout(1_200);
      await scope.getByRole("tab", { name: "Charts" }).click();
      await expect.poll(() => samples(page)).toBeGreaterThan(kept);
    });
  });
}

test("charts screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  test.setTimeout(120_000);
  const dir = "test-results/screenshots";
  for (const theme of ["dark", "light"]) {
    await page.addInitScript((value) => localStorage.setItem("outpace-dash:theme", value), theme);
    await page.setViewportSize({ width: 1280, height: 1100 });
    await page.goto("/overview?engine=home");
    const detail = page.getByRole("region", { name: "Stream detail" });
    await detail.getByRole("tab", { name: "Charts" }).click();
    await expect.poll(() => samples(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(15);
    await detail.locator('[data-chart="transfer"] .recharts-surface').hover();
    await page.screenshot({ path: `${dir}/charts-desktop-${theme}.png`, fullPage: true });
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/overview?engine=home");
    await page
      .getByRole("list", { name: "Activity" })
      .getByRole("button", { name: /^Synthetic channel A/ })
      .click();
    const sheet = page.getByRole("dialog", { name: "Stream detail" });
    await sheet.getByRole("tab", { name: "Charts" }).click();
    await expect.poll(() => samples(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(10);
    await page.screenshot({ path: `${dir}/charts-phone-${theme}.png` });
  }
});
