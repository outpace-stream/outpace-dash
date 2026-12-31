import { expect, type Page, test } from "@playwright/test";

// Synthetic placeholder id only (see AGENTS.md, identifier hygiene).
const ID = "0123456789abcdef0123456789abcdef01234567";
const SIDEBAR_KEY = "outpace-dash:sidebar";

/** Phones, a tablet, a short laptop and desktops up to 1440p. */
const viewports = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 600 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
  { width: 2560, height: 1440 },
];

/** Routes that stress the shell: the landing page, a long page and a disabled-heavy one. */
const routes = ["/overview", "/settings", "/engine", "/broadcasts"];

/** The sidebar's groups and entries, in order. */
const order = [
  ["System", ["Overview", "Engine", "Settings"]],
  ["Watch", ["Play", "Search", "Lists", "Cast devices", "Origin HLS"]],
  ["Broadcast & seed", ["Broadcasts", "Support sources"]],
] as const;

async function startCollapsed(page: Page, collapsed: boolean) {
  await page.addInitScript(
    ([key, value]) => {
      try {
        if (value) localStorage.setItem(key, "collapsed");
        else localStorage.removeItem(key);
      } catch {
        // Storage blocked: the sidebar starts expanded.
      }
    },
    [SIDEBAR_KEY, collapsed] as const,
  );
}

/** No element reaches past the right edge and the page does not scroll sideways. */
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

/** On tablets and desktops only the main area scrolls, never the document. */
async function expectDocumentDoesNotScroll(page: Page) {
  const { scrollHeight, height } = await page.evaluate(() => ({
    scrollHeight: document.documentElement.scrollHeight,
    height: window.innerHeight,
  }));
  expect(scrollHeight).toBeLessThanOrEqual(height);
}

/**
 * Every sidebar entry and control can be seen in full: the controls around the nav sit inside the
 * window, and each nav entry fits the sidebar's width and comes into view by scrolling the nav
 * (which scrolls on its own when the window is short).
 */
async function expectSidebarReachable(page: Page) {
  const sidebar = page.locator("aside");
  const result = await sidebar.evaluate((aside) => {
    const height = window.innerHeight;
    const asideRect = aside.getBoundingClientRect();
    const nav = aside.querySelector("nav[aria-label='Sections']") as HTMLElement;
    const navRect = nav.getBoundingClientRect();
    const problems: string[] = [];
    if (asideRect.bottom > height + 1) problems.push(`sidebar ends at ${asideRect.bottom}`);
    for (const control of aside.querySelectorAll("button, a")) {
      const rect = control.getBoundingClientRect();
      const name = control.getAttribute("aria-label") ?? control.textContent ?? "";
      if (rect.left < asideRect.left - 1 || rect.right > asideRect.right + 1) {
        problems.push(`${name} is wider than the sidebar`);
      }
      if (nav.contains(control)) continue;
      if (rect.top < -1 || rect.bottom > height + 1) problems.push(`${name} is cut off`);
    }
    const overflowing = nav.scrollHeight > nav.clientHeight + 1;
    if (overflowing && getComputedStyle(nav).overflowY !== "auto") {
      problems.push("the nav overflows without scrolling");
    }
    for (const entry of nav.querySelectorAll("a, button")) {
      entry.scrollIntoView({ block: "nearest" });
      const rect = entry.getBoundingClientRect();
      const current = nav.getBoundingClientRect();
      if (rect.top < current.top - 1 || rect.bottom > current.bottom + 1) {
        problems.push(`${entry.textContent} cannot be scrolled into view`);
      }
    }
    nav.scrollTop = 0;
    return { problems, navHeight: navRect.height };
  });
  expect(result.problems).toEqual([]);
  // At least a few entries show at once even on a short window.
  expect(result.navHeight).toBeGreaterThan(120);
}

for (const viewport of viewports) {
  const phone = viewport.width < 768;
  for (const collapsed of [false, true]) {
    const state = collapsed ? "collapsed" : "expanded";
    test.describe(`shell ${viewport.width}x${viewport.height} ${state}`, () => {
      test.use({ viewport });
      test.beforeEach(async ({ page }) => startCollapsed(page, collapsed));

      test("/ lands on Overview and the sections show in order", async ({ page }) => {
        await page.goto("/");
        await expect(page).toHaveURL(/\/overview$/);
        await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
        if (phone) {
          await expect(page.locator("aside")).toBeHidden();
          const tabs = page.getByRole("navigation", { name: "Tabs" });
          await expect(tabs.locator("a, button")).toHaveText([
            "Overview",
            "Play",
            "Search",
            "Broadcast",
            "More",
          ]);
          await tabs.getByRole("button", { name: "More" }).click();
          const sheet = page.getByRole("dialog", { name: "More" });
          const more = sheet.getByRole("navigation", { name: "More sections" });
          await expect(more.getByRole("list")).toHaveCount(3);
          await expect(more.getByRole("list").nth(0)).toHaveAccessibleName("System");
          await expect(more.getByRole("list").nth(1)).toHaveAccessibleName("Watch");
          await expect(more.getByRole("list").nth(2)).toHaveAccessibleName("Broadcast & seed");
          await expect(more.getByRole("link")).toHaveText([
            "Engine",
            "Settings",
            "Lists",
            "Cast devices",
            "Origin HLS",
            "Support sources",
          ]);
          await page.waitForTimeout(600);
          await expectNoHorizontalOverflow(page);
          return;
        }
        const toggle = page.getByRole("button", {
          name: collapsed ? "Expand sidebar" : "Collapse sidebar",
        });
        await expect(toggle).toHaveAttribute("aria-expanded", String(!collapsed));
        const nav = page.getByRole("navigation", { name: "Sections" });
        const lists = nav.getByRole("list");
        await expect(lists).toHaveCount(order.length);
        for (const [index, [group, entries]] of order.entries()) {
          await expect(lists.nth(index)).toHaveAccessibleName(group);
          const items = lists.nth(index).getByRole("listitem");
          await expect(items).toHaveCount(entries.length);
          for (const [position, entry] of entries.entries()) {
            await expect(items.nth(position).locator("a, button")).toHaveAccessibleName(
              new RegExp(`^${entry}`),
            );
          }
        }
        await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute(
          "aria-current",
          "page",
        );
        const width = await page.locator("aside").evaluate((aside) => aside.clientWidth);
        expect(width).toBeLessThanOrEqual(collapsed ? 64 : 240);
      });

      for (const route of routes) {
        test(`${route} fits`, async ({ page }) => {
          await page.goto(`${route}?engine=home`);
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          await expect(
            page.getByRole("button", { name: /^Engine: Home server,/ }).filter({ visible: true }),
          ).toBeVisible();
          await expectNoHorizontalOverflow(page);
          if (!phone) {
            await expectDocumentDoesNotScroll(page);
            await expectSidebarReachable(page);
          }
        });
      }

      if (!phone) {
        test("the engine and theme menus open and fit", async ({ page }) => {
          await page.goto("/overview?engine=home");
          const aside = page.locator("aside");
          await aside.getByRole("button", { name: /^Engine: Home server,/ }).click();
          await expect(page.getByRole("menuitemradio", { name: /Office laptop/ })).toBeVisible();
          await expectNoHorizontalOverflow(page);
          await page.keyboard.press("Escape");
          await aside.getByRole("button", { name: /^Theme: / }).click();
          await expect(page.getByRole("menuitemradio", { name: "Light" })).toBeVisible();
          await expectNoHorizontalOverflow(page);
          await page.keyboard.press("Escape");
        });
      }
    });
  }
}

test.describe("collapsible sidebar", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the toggle collapses to a rail, is remembered and expands again", async ({ page }) => {
    await page.goto("/overview?engine=home");
    const aside = page.locator("aside");
    await expect(aside.getByText("Live updates on")).toBeVisible();
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(aside).toHaveAttribute("data-collapsed", "true");
    const expand = page.getByRole("button", { name: "Expand sidebar" });
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await expect(expand).toBeFocused();
    expect(await aside.evaluate((element) => element.clientWidth)).toBeLessThanOrEqual(64);

    await page.reload();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await page.reload();
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  });

  test("the toggle works from the keyboard", async ({ page }) => {
    await page.goto("/overview?engine=home");
    const toggle = page.getByRole("button", { name: "Collapse sidebar" });
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeFocused();
  });

  test("a stored value that cannot be read leaves the sidebar expanded", async ({ page }) => {
    await page.addInitScript(() => {
      Storage.prototype.getItem = () => {
        throw new Error("blocked");
      };
      Storage.prototype.setItem = () => {
        throw new Error("blocked");
      };
    });
    await page.goto("/overview?engine=home");
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  });

  test("rail icons have tooltips, and the status opens in full", async ({ page }) => {
    await startCollapsed(page, true);
    await page.goto("/overview?engine=home");
    const nav = page.getByRole("navigation", { name: "Sections" });
    await nav.getByRole("link", { name: "Settings" }).hover();
    await expect(page.getByRole("tooltip", { name: "Settings" })).toBeVisible();
    await page.mouse.move(640, 400);

    // Keyboard focus shows the tooltip too.
    await nav.getByRole("link", { name: "Engine" }).focus();
    await expect(page.getByRole("tooltip", { name: "Engine" })).toBeVisible();

    const status = page.locator("aside").getByRole("button", { name: /Dashboard server/ });
    await expect(status).toHaveAccessibleName(/Live updates on/);
    await status.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByTestId("server-status")).toContainText("Dashboard server online");
    await expect(dialog.getByTestId("feed-status")).toHaveText("Live updates on");
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");
  });

  test("the now playing entry stays reachable in the rail", async ({ page }) => {
    await startCollapsed(page, true);
    await page.goto("/play?engine=home");
    await page.getByRole("textbox", { name: "Stream" }).fill(ID);
    await page
      .getByRole("form", { name: "Play a stream" })
      .getByRole("button", { name: "Watch in browser", exact: true })
      .click();
    await expect(page).toHaveURL(/\/watch\?engine=home$/);
    const nav = page.getByRole("navigation", { name: "Sections" });
    await nav.getByRole("link", { name: "Overview" }).click();
    const entry = page.getByRole("navigation", { name: "Now playing" }).getByRole("link");
    await expect(entry).toHaveAccessibleName(/^Now playing: /);
    await entry.hover();
    await expect(page.getByRole("tooltip", { name: /^Now playing: / })).toBeVisible();
    await entry.click();
    await expect(page).toHaveURL(/\/watch\?engine=home$/);
    await expectSidebarReachable(page);
  });

  test("sidebar screenshots", async ({ page }) => {
    test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to capture PR screenshots");
    const dir = "test-results/screenshots";
    for (const theme of ["dark", "light"]) {
      for (const collapsed of [false, true]) {
        await page.addInitScript(
          ([value, rail]) => {
            localStorage.setItem("outpace-dash:theme", value);
            if (rail) localStorage.setItem("outpace-dash:sidebar", "collapsed");
            else localStorage.removeItem("outpace-dash:sidebar");
          },
          [theme, collapsed] as const,
        );
        const state = collapsed ? "collapsed" : "expanded";
        for (const size of [
          { width: 1280, height: 800 },
          { width: 1024, height: 600 },
        ]) {
          await page.setViewportSize(size);
          await page.goto("/overview?engine=home");
          await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
          await page.waitForTimeout(500);
          await page.screenshot({
            path: `${dir}/sidebar-${state}-${size.width}x${size.height}-${theme}.png`,
          });
        }
        if (collapsed) {
          await page.setViewportSize({ width: 1280, height: 800 });
          await page
            .getByRole("navigation", { name: "Sections" })
            .getByRole("link", {
              name: "Play",
            })
            .hover();
          await expect(page.getByRole("tooltip", { name: "Play" })).toBeVisible();
          await page.screenshot({ path: `${dir}/sidebar-tooltip-${theme}.png` });
          await page.mouse.move(640, 400);
        }
      }
    }
    for (const size of [
      { width: 360, height: 640 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(size);
      await page.goto("/overview?engine=home");
      await page.getByRole("button", { name: "More" }).click();
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${dir}/sidebar-phone-more-${size.width}.png` });
      await page.keyboard.press("Escape");
    }
  });
});
