import { expect, type Page, test } from "@playwright/test";

import { mockEnginesLong } from "../src/mock/engines.ts";

const viewports = [
  { name: "phone", width: 360, height: 760 },
  { name: "desktop", width: 1280, height: 800 },
];

const routes = [
  "/streams",
  "/play",
  "/broadcasts",
  "/support",
  "/cast",
  "/origin-hls",
  "/network",
  "/engine",
  "/settings/engines",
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

for (const viewport of viewports) {
  test.describe(`${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    for (const route of routes) {
      test(`no horizontal scroll on ${route}`, async ({ page }) => {
        await page.goto(`${route}?engine=home`);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(page.getByTestId("scope-chip")).toContainText("Home server");
        await expectNoHorizontalOverflow(page);
      });
    }

    test("engine switcher menu fits", async ({ page }) => {
      await page.goto("/streams");
      await page.getByRole("button", { name: /^Engine scope:.*3 engines/ }).click();
      await expect(page.getByRole("menuitemradio", { name: /Office laptop/ })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.keyboard.press("Escape");
    });
  });
}

test.describe("phone navigation", () => {
  test.use({ viewport: { width: 360, height: 760 } });

  test("totals are a 2x2 grid and the More sheet fits", async ({ page }) => {
    await page.goto("/streams");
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
    await page.goto("/streams");
    const streamsTab = page.getByRole("navigation", { name: "Tabs" }).getByRole("link", {
      name: "Streams",
    });
    await expect(streamsTab).toHaveAttribute("aria-current", "page");
    // Tab from the top of the page until the Streams tab has focus.
    let reached = false;
    for (let presses = 0; presses < 30 && !reached; presses++) {
      await page.keyboard.press("Tab");
      reached = await streamsTab.evaluate((element) => element === document.activeElement);
    }
    expect(reached).toBe(true);
    const ring = await streamsTab.evaluate((element) => getComputedStyle(element).boxShadow);
    expect(ring).not.toBe("none");
  });

  test("long engine names and a config error fit", async ({ page }) => {
    await page.route("**/api/engines", (route) => route.fulfill({ json: mockEnginesLong }));
    await page.goto("/streams?engine=living-room-media-server-with-a-long-id");
    await expect(page.getByTestId("scope-chip")).toContainText("Living room media server");
    await expect(page.getByRole("alert")).toContainText("unterminated string");
    await expectNoHorizontalOverflow(page);
    await page.getByRole("button", { name: /^Engine scope:/ }).click();
    await expect(page.getByRole("menuitemradio", { name: /Second engine/ })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");
    await page.goto("/streams?engine=2");
    await expect(page.getByTestId("scope-chip")).toContainText("Second engine");
    await expect(page).toHaveURL(/\?engine=2$/);
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("totals sit six across", async ({ page }) => {
    await page.goto("/streams");
    const tiles = page.getByRole("region", { name: "Totals" }).locator("[data-total]");
    const tops = await tiles.evaluateAll((elements) =>
      elements.map((element) => Math.round(element.getBoundingClientRect().top)),
    );
    expect(tops).toHaveLength(6);
    expect(new Set(tops).size).toBe(1);
  });
});

test("screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  const dir = "test-results/screenshots";
  for (const theme of ["dark", "light"]) {
    await page.addInitScript((value) => {
      localStorage.setItem("outpace-dash:theme", value);
      localStorage.setItem("outpace-dash:engine", "all");
    }, theme);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/streams");
    await expect(page.getByTestId("scope-chip")).toContainText("All engines (3)");
    await page.screenshot({ path: `${dir}/desktop-${theme}.png` });
    await page.getByRole("button", { name: /^Engine scope:/ }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${dir}/desktop-switcher-${theme}.png` });
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto("/streams?engine=home");
    await expect(page.getByTestId("scope-chip")).toContainText("Home server");
    await page.screenshot({ path: `${dir}/phone-${theme}.png` });
  }
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/streams");
  await page.getByRole("button", { name: "More" }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${dir}/phone-more.png` });
});

test.describe("broadcasts", () => {
  for (const viewport of viewports) {
    test.describe(`${viewport.name} ${viewport.width}px`, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height } });
      const phone = viewport.width < 768;

      test("list, dialogs and the All engines view fit", async ({ page }) => {
        await page.goto("/broadcasts?engine=home");
        const list = phone
          ? page.getByRole("list", { name: "Broadcasts" })
          : page.getByRole("table", { name: "Broadcasts" });
        await expect(list).toBeVisible();
        await expect(list.getByText("my-channel", { exact: true })).toBeVisible();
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

        await page.evaluate(() => localStorage.setItem("outpace-dash:engine", "all"));
        await page.goto("/broadcasts");
        await expect(page.getByTestId("broadcasts-disabled")).toBeVisible();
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
    await page.evaluate(() => localStorage.setItem("outpace-dash:engine", "all"));
    await page.goto("/broadcasts");
    await expect(page.getByTestId("broadcasts-disabled")).toBeVisible();
    await page.screenshot({ path: `${dir}/broadcasts-all-${name}.png`, fullPage: true });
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
    await page.getByRole("button", { name: "Actions for synthetic-origin" }).first().click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/broadcasts-delete-${name}.png` });
    await page.keyboard.press("Escape");
  }
});
