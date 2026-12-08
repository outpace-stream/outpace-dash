import { expect, type Page, test } from "@playwright/test";

import { mockAnswer } from "../src/mock/answer.ts";
import { type mockProperties, resetMockProperties } from "../src/mock/properties.ts";

/**
 * The Settings editor at phone and desktop widths: open editors, the review bar, inline errors,
 * pending markers and the save answer must all fit without sideways scrolling, and the review
 * bar must stay above the phone tab bar. Property routes are answered in the test process (each
 * test starts from the same state), so the preview server's shared mock is never written to.
 */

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

/** Answers `/e/home/properties*` from this process's copy of the mock engine. */
async function routeProperties(page: Page) {
  resetMockProperties();
  const sent: unknown[] = [];
  await page.route("**/e/home/properties**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postData() ?? undefined;
    if (request.method() === "PATCH") sent.push(JSON.parse(body ?? "{}"));
    const answer = mockAnswer(request.method(), `${url.pathname}${url.search}`, body);
    if (!answer) return route.fulfill({ status: 404, body: "Not Found" });
    await route.fulfill({ status: answer.status, json: answer.body });
  });
  return sent;
}

for (const viewport of viewports) {
  test.describe(`settings editor ${viewport.name} ${viewport.width}px`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("editors, errors and the review bar fit", async ({ page }) => {
      const sent = await routeProperties(page);
      await page.goto("/settings?engine=home&group=http");
      await page.getByRole("button", { name: "Edit http.bind" }).click();
      await page.getByLabel("New value for http.bind").fill("nowhere");
      await page.getByRole("button", { name: "Edit http.allowed_hosts" }).click();
      await page.getByRole("button", { name: "Add item" }).click();
      await page
        .getByLabel("New value for http.allowed_hosts, item 3")
        .fill("a-rather-long-host-name.media.example.internal");
      await page.getByRole("button", { name: "Edit http.host_check" }).click();
      await page.getByLabel("New value for http.host_check").selectOption("strict");

      const bar = page.getByTestId("review-bar");
      await expect(bar).toContainText("3 changes");
      await bar.getByRole("button", { name: "Apply" }).click();
      await expect(page.getByTestId("apply-invalid")).toBeVisible();
      await expect(page.locator('[data-property="http.bind"]')).toContainText("Expected host:port");
      await bar.getByText("Review changes").click();
      await expectNoHorizontalOverflow(page);

      if (viewport.width < 768) {
        // The bar sits above the fixed tab bar, never under it.
        const tabs = await page.getByRole("navigation", { name: "Tabs" }).boundingBox();
        const box = await bar.boundingBox();
        expect(tabs && box && box.y + box.height <= tabs.y + 1).toBe(true);
      }

      await page.getByLabel("New value for http.bind").fill("0.0.0.0:7000");
      await bar.getByRole("button", { name: "Apply" }).click();
      await expect(page.getByTestId("apply-result")).toContainText("http.bind");
      await expect(page.getByTestId("pending-notice")).toBeVisible();
      await expect(page.locator('[data-property="http.bind"] [data-pending]')).toBeVisible();
      await expect(page.getByTestId("review-bar")).toHaveCount(0);
      expect(sent).toHaveLength(2);
      expect(sent[1]).toMatchObject({ if_revision: 3 });
      await expectNoHorizontalOverflow(page);
    });

    test("a revision conflict lists what changed and fits", async ({ page }) => {
      resetMockProperties();
      let conflicted = false;
      const revisions: unknown[] = [];
      await page.route("**/e/home/properties**", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (request.method() === "PATCH") {
          const sent = JSON.parse(request.postData() ?? "{}") as { if_revision?: number };
          revisions.push(sent.if_revision);
          if (!conflicted) {
            conflicted = true;
            return route.fulfill({
              status: 409,
              json: { error: { code: "revision_conflict", revision: 4 } },
            });
          }
          return route.fulfill({
            json: { revision: 5, applied: [{ path: "engine.max_sessions" }], pending: [] },
          });
        }
        const answer = mockAnswer("GET", `${url.pathname}${url.search}`) as {
          body: ReturnType<typeof mockProperties>;
        };
        const body = structuredClone(answer.body);
        if (conflicted) {
          // Another client changed two values meanwhile.
          body.revision = 4;
          (body.properties["http.media_cors_origins"] as { value: unknown }).value = [
            "https://another-dashboard.example.com:8443",
            "https://third-origin.example.org",
          ];
          (body.properties["engine.max_sessions"] as { value: unknown }).value = 2;
        }
        await route.fulfill({ json: body });
      });
      await page.goto("/settings?engine=home");
      await page.getByRole("button", { name: "Edit engine.max_sessions" }).click();
      await page.getByLabel("New value for engine.max_sessions").fill("4");
      await page.getByTestId("review-bar").getByRole("button", { name: "Apply" }).click();
      const conflict = page.getByTestId("apply-conflict");
      await expect(conflict).toContainText("http.media_cors_origins");
      await expect(conflict).toContainText("you are changing this too");
      await expect(page.getByLabel("New value for engine.max_sessions")).toHaveValue("4");
      await expectNoHorizontalOverflow(page);

      await page.getByTestId("review-bar").getByRole("button", { name: "Apply" }).click();
      await expect(page.getByTestId("apply-result")).toBeVisible();
      expect(revisions).toEqual([3, 4]);
    });

    test("a secret and the save answer fit", async ({ page }) => {
      await routeProperties(page);
      await page.goto("/settings?engine=home&group=proxy");
      await page.getByRole("button", { name: "Set new value for proxy.url" }).click();
      const input = page.getByLabel("New value for proxy.url");
      await expect(input).toHaveAttribute("type", "password");
      await expect(input).toHaveValue("");
      await input.fill("socks5://proxy.example:1080");
      await expectNoHorizontalOverflow(page);
      await page.getByTestId("review-bar").getByRole("button", { name: "Discard" }).click();

      await page.getByRole("button", { name: /Save to config file/ }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Save" }).click();
      await expect(page.getByTestId("save-result")).toContainText(
        "stream.hls.window_segments is saved",
      );
      await expectNoHorizontalOverflow(page);
    });
  });
}
