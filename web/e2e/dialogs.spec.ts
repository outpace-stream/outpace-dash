import { expect, type Page, test } from "@playwright/test";

/**
 * Confirm dialogs carry stream and broadcast names. A long title with unbroken tokens (a URL, a
 * 40-hex id) must wrap, clamp, keep the dialog inside the viewport and leave its buttons in view.
 */

const PLACEHOLDER = "0123456789abcdef0123456789abcdef01234567";
/** Synthetic title only: a long fake URL and the placeholder id, repeated past three lines. */
const LONG_TITLE = `Synthetic https://example.com/live/${"segment".repeat(12)}/${PLACEHOLDER}.m3u8?token=${"x".repeat(80)} ${PLACEHOLDER}${PLACEHOLDER} ${"long words ".repeat(30)}`;

const viewports = [
  { name: "phone", width: 360, height: 760 },
  { name: "desktop", width: 1280, height: 800 },
];

/** Every element of the open dialog fits inside the viewport, and the page does not scroll sideways. */
async function expectDialogFits(page: Page) {
  const result = await page.evaluate(() => {
    document.documentElement.style.overflowX = "visible";
    document.body.style.overflowX = "visible";
    const width = window.innerWidth;
    const dialog = document.querySelector('[role="alertdialog"], [role="dialog"]');
    const offenders = [...(dialog?.querySelectorAll("*") ?? []), ...(dialog ? [dialog] : [])]
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && (rect.left < -1 || rect.right > width + 1);
      })
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`.slice(0, 120));
    const scrollWidth = document.documentElement.scrollWidth;
    document.documentElement.style.overflowX = "";
    document.body.style.overflowX = "";
    return { found: dialog !== null, scrollWidth, width, offenders };
  });
  expect(result.found).toBe(true);
  expect(result.offenders).toEqual([]);
  expect(result.scrollWidth).toBeLessThanOrEqual(result.width);
}

for (const viewport of viewports) {
  test.describe(`dialogs ${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("the list rename and remove dialogs fit", async ({ page }) => {
      const list = {
        id: "0123456789abcdef",
        name: `Synthetic ${"x".repeat(118)}`,
        channels: 0,
        unsupported: 3,
        remote: true,
        failed: false,
      };
      await page.route("**/e/home/lists", (route) => route.fulfill({ json: [list] }));
      await page.goto("/lists?engine=home");
      const side = page.getByRole("navigation", { name: "Lists" }).getByTitle(list.name);
      if (viewport.width >= 1024) await side.click();
      else await page.getByLabel("Channel list").selectOption(list.id);
      const menu = page.getByRole("button", { name: /^Manage / });
      const pick = async (action: string) => {
        await menu.click();
        await page.getByRole("menuitem", { name: action, exact: true }).click();
      };
      for (const [button, role] of [
        ["Rename", "dialog"],
        ["Remove", "alertdialog"],
      ] as const) {
        await pick(button);
        const dialog = page.getByRole(role);
        await expect(dialog).toBeVisible();
        await expectDialogFits(page);
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(dialog).toBeHidden();
        // The menu that opened it takes the focus back.
        await expect(menu).toBeFocused();
      }

      // After a rename, too; after removing the last list the menu is gone, so Add list takes it.
      await page.route(`**/e/home/lists/${list.id}`, async (route) => {
        if (route.request().method() === "DELETE") {
          await page.route("**/e/home/lists", (all) => all.fulfill({ json: [] }));
          return route.fulfill({ status: 204 });
        }
        list.name = route.request().postDataJSON().name;
        return route.fulfill({ json: list });
      });
      await pick("Rename");
      await page.getByRole("dialog").getByLabel("List name").fill("Synthetic renamed");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(menu).toBeFocused();
      await pick("Remove");
      await page.getByRole("button", { name: "Remove list" }).click();
      await expect(page.getByRole("alertdialog")).toBeHidden();
      await expect(page.getByRole("button", { name: "Add list" })).toBeFocused();
    });

    test("the kill dialog wraps and clamps a long stream title", async ({ page }) => {
      const streams = [
        {
          network: "ace",
          // Not a mock stream, so no status overrides the title.
          id: `cid:${"0".repeat(40)}`,
          clients: 1,
          viewers: [],
          metadata: { title: LONG_TITLE },
        },
      ];
      // Answered here so the shared preview mock is never mutated. Without the event feed the
      // page keeps polling the list, so the feed's mock streams never replace this one.
      await page.route("**/api/events", (route) => route.abort());
      await page.route("**/e/home/streams", (route) => route.fulfill({ json: { streams } }));
      // The stream's status is a mock stream's, retitled.
      await page.route(`**/e/home/streams/ace/cid%3A${"0".repeat(40)}/status`, async (route) => {
        const real = await route.fetch({
          url: route.request().url().replace("0".repeat(40), PLACEHOLDER),
        });
        const json = await real.json();
        return route.fulfill({
          json: { ...json, metadata: { ...json.metadata, title: LONG_TITLE } },
        });
      });
      await page.route("**/e/**", (route) =>
        route.request().method() === "DELETE" ? route.fulfill({ status: 204 }) : route.fallback(),
      );
      await page.goto("/overview?engine=home");
      if (viewport.width < 768) {
        await page
          .getByRole("list", { name: "Activity" })
          .getByRole("button", { name: /^Synthetic https/ })
          .click();
        await page
          .getByRole("dialog", { name: "Stream detail" })
          .getByRole("button", { name: "Kill" })
          .click();
      } else {
        await page
          .getByRole("table", { name: "Activity" })
          .getByRole("button", { name: /^Kill Synthetic https/ })
          .click();
      }
      const dialog = page.getByRole("alertdialog");
      const heading = dialog.getByRole("heading");
      await expect(heading).toContainText("Synthetic https");
      // Let the open animation finish before measuring.
      await page.waitForTimeout(300);
      await expectDialogFits(page);
      // Clamped: the heading shows at most three lines and hides the rest.
      const clamp = await heading.evaluate((element) => ({
        height: element.clientHeight,
        scroll: element.scrollHeight,
        line: Number.parseFloat(getComputedStyle(element).lineHeight),
      }));
      expect(clamp.height).toBeLessThanOrEqual(clamp.line * 3 + 1);
      expect(clamp.scroll).toBeGreaterThan(clamp.height);
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole("button", { name: "Kill stream" })).toBeInViewport({
        ratio: 1,
      });
      // The full title stays available as the heading's tooltip.
      await expect(heading).toHaveAttribute("title", `Kill ${LONG_TITLE}?`);
    });
  });
}
