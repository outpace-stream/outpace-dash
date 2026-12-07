import { expect, type Page, test } from "@playwright/test";

/** Cast devices page and the Streams monitor's Play and Cast actions. */

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "cid:0123456789abcdef0123456789abcdef01234567";

const viewports = [
  { name: "phone", width: 360, height: 760 },
  { name: "desktop", width: 1280, height: 800 },
];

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

/** Answers cast commands here so the shared mock state stays untouched for other tests. */
async function captureCommands(page: Page) {
  const posts: { path: string; body: string | null }[] = [];
  await page.route("**/e/home/cast/targets/*/*", (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    const path = new URL(request.url()).pathname;
    posts.push({ path, body: request.postData() });
    if (path.endsWith("/stop")) return route.fulfill({ status: 204 });
    return route.fulfill({
      json: { target: path.split("/")[5], network: "ace", id: ID, url: null },
    });
  });
  return posts;
}

/** Opens the detail of the home engine's first stream: the table row on a desktop, the sheet on a phone. */
async function openStream(page: Page, phone: boolean) {
  await page.goto("/streams?engine=home");
  if (phone) {
    await page
      .getByRole("list", { name: "Streams" })
      .getByRole("button", { name: /^Synthetic channel A/ })
      .click();
    return page.getByRole("dialog", { name: "Stream detail" });
  }
  await page
    .getByRole("table", { name: "Streams" })
    .getByRole("button", { name: /^Synthetic channel A/ })
    .click();
  return page.getByRole("region", { name: "Stream detail" });
}

for (const viewport of viewports) {
  const phone = viewport.width < 640;
  test.describe(`cast ${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("each engine's states fit", async ({ page }) => {
      await page.goto("/cast?engine=home");
      await expect(page.locator("[data-cast-target]")).toHaveCount(3);
      await expect(page.getByText("playing")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.goto("/cast?engine=nas");
      await expect(page.getByTestId("cast-off")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.goto("/cast?engine=office");
      await expect(page.getByRole("alert").first()).toContainText("could not reach");
      await expectNoHorizontalOverflow(page);
    });

    test("stop asks for confirmation before posting", async ({ page }) => {
      const posts = await captureCommands(page);
      await page.goto("/cast?engine=home");
      const tv = page.locator('[data-cast-target="a1b2c3d4e5f60718"]');
      await expect(tv.getByText("playing")).toBeVisible();
      await tv.getByRole("button", { name: "Stop", exact: true }).click();
      await expect(
        tv.getByRole("button", { name: "Stop whatever Living room TV is playing" }),
      ).toBeFocused();
      expect(posts).toEqual([]);
      await expectNoHorizontalOverflow(page);
      await tv.getByRole("button", { name: "Stop whatever Living room TV is playing" }).click();
      await expect
        .poll(() => posts.map((post) => post.path))
        .toEqual(["/e/home/cast/targets/a1b2c3d4e5f60718/stop"]);
    });

    test("casts a pasted id", async ({ page }) => {
      const posts = await captureCommands(page);
      await page.goto("/cast?engine=home");
      const form = page.getByRole("form", { name: "Cast a stream" });
      await form.getByRole("textbox", { name: "Stream" }).fill(ID);
      await form.getByRole("button", { name: "Cast" }).click();
      await expect(form.getByRole("status")).toContainText("Casting");
      expect(posts).toEqual([
        {
          path: "/e/home/cast/targets/a1b2c3d4e5f60718/play",
          body: JSON.stringify({ network: "ace", id: ID }),
        },
      ]);
      await expectNoHorizontalOverflow(page);
    });

    test("Play on a stream opens the player", async ({ page }) => {
      const detail = await openStream(page, phone);
      const manifest = page.waitForRequest((request) =>
        request.url().endsWith(`/e/home/streams/ace/${ID}.m3u8`),
      );
      await detail.getByRole("link", { name: "Play" }).click();
      await expect(page).toHaveURL(/\/play\?engine=home&tab=stream$/);
      await manifest;
      await expect(page.getByTestId("player")).toBeVisible();
      await expect(page.getByRole("textbox", { name: "Stream", includeHidden: true })).toHaveValue(
        ID,
      );
      await expectNoHorizontalOverflow(page);
    });

    test("Cast on a stream opens the renderer picker", async ({ page }) => {
      const posts = await captureCommands(page);
      const detail = await openStream(page, phone);
      await detail.getByRole("button", { name: "Cast" }).click();
      const picker = page.getByRole("dialog", { name: "Cast Synthetic channel A" });
      await expect(picker.getByRole("button", { name: /^Cast to / })).toHaveCount(3);
      await expectNoHorizontalOverflow(page);
      await picker.getByRole("button", { name: "Cast to Living room TV" }).click();
      await expect(picker.getByRole("status")).toContainText("Casting to Living room TV.");
      expect(posts.map((post) => post.body)).toEqual([JSON.stringify({ network: "ace", id: ID })]);
    });

    test("no Cast action on an engine with casting off", async ({ page }) => {
      await page.goto("/streams?engine=nas");
      if (phone) {
        await page
          .getByRole("list", { name: "Streams" })
          .getByRole("button", { name: /^Synthetic channel A/ })
          .click();
        const sheet = page.getByRole("dialog", { name: "Stream detail" });
        await expect(sheet.getByRole("link", { name: "Play" })).toBeVisible();
        await expect(sheet.getByRole("button", { name: "Cast" })).toHaveCount(0);
      } else {
        const table = page.getByRole("table", { name: "Streams" });
        await expect(table.getByRole("link", { name: "Play Synthetic channel A" })).toBeVisible();
        await expect(table.getByRole("button", { name: "Cast Synthetic channel A" })).toHaveCount(
          0,
        );
      }
    });
  });
}

test("cast screenshots", async ({ page }) => {
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
  const dir = "test-results/screenshots";
  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/cast");
    await expect(page.locator("[data-cast-target]")).toHaveCount(3);
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${dir}/cast-${viewport.name}.png`, fullPage: true });
  }
});
