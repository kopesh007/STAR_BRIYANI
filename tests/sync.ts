import { isolatedGuest } from "./guest";
import { chromium, type Page } from "playwright-core";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
const url = "http://127.0.0.1:3100";
async function run() {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const guest = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    }),
    other = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
  const button = (page: Page, name: string) =>
    page.getByRole("button", { name, exact: true });
  try {
    await isolatedGuest(guest);
    for (const page of [guest, other]) {
      page.setDefaultTimeout(15000);
      await page.routeWebSocket(/webpack-hmr/, () => {});
    }
    await other.addInitScript(() => {
      const metrics = { lcp: 0, cls: 0 };
      Object.assign(window, { starMetrics: metrics });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) metrics.lcp = e.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const shift = e as PerformanceEntry & {
            hadRecentInput: boolean;
            value: number;
          };
          if (!shift.hadRecentInput) metrics.cls += shift.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    });
    await Promise.all([
      guest.goto(url, { timeout: 90000 }),
      other.goto(url, { timeout: 90000 }),
    ]);
    await guest.waitForTimeout(1200);
    const before = Number.parseInt(
      await other.locator(".live strong").innerText(),
    );
    assert.ok(before > 6);
    await button(guest, "View Chicken Biryani").focus();
    await guest.keyboard.press("Enter");
    await guest.getByRole("dialog").waitFor();
    await guest.keyboard.press("Escape");
    await guest.getByRole("dialog").waitFor({ state: "detached" });
    await guest.waitForTimeout(200);
    const returned = await button(guest, "View Chicken Biryani").evaluate(
      (el) => document.activeElement === el,
    );
    console.log("Keyboard focus restored", returned);
    await button(guest, "Add Chicken Biryani").click();
    await guest.locator(".floating").click();
    await button(guest, "Choose pickup time").click();
    await guest.locator(".slot-list button:enabled").last().click();
    await button(guest, "Sign in to continue").click();
    await button(guest, "Continue as demo guest").click();
    await guest.getByLabel("Pickup name").fill("Recovery test");
    const start = Date.now();
    await guest.getByRole("button", { name: /Pay .* & book/ }).click();
    await button(guest, "Complete test payment").waitFor();
    await other
      .locator(".live strong")
      .filter({ hasText: String(before - 1) + " portions left" })
      .waitFor();
    const holdMs = Date.now() - start;
    const cancel = Date.now();
    await button(guest, "Simulate failed payment").click();
    await other
      .locator(".live strong")
      .filter({ hasText: String(before) + " portions left" })
      .waitFor();
    const releaseMs = Date.now() - cancel;
    await guest.getByText("Payment failed. No booking made.").waitFor();
    await button(guest, "Review cart").click();
    await guest
      .getByRole("dialog")
      .getByText("Chicken Biryani", { exact: true })
      .waitFor();
    await button(guest, "Remove Chicken Biryani").click();
    await guest.waitForTimeout(350);
    const metrics = await other.evaluate(
      () =>
        (window as Window & typeof globalThis & { starMetrics: object })
          .starMetrics,
    );
    await other.setViewportSize({ width: 320, height: 740 });
    await other.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    const view = await other.evaluate(() => ({
      width: innerWidth,
      content: document.documentElement.scrollWidth,
    }));
    const result = {
      browser: "Edge " + browser.version(),
      environment:
        "Headless local development server, one emulated mobile load, no throttling",
      ...metrics,
      holdMs,
      releaseMs,
      returned,
      view,
    };
    console.log(result);
    writeFileSync("docs/lab.json", JSON.stringify(result, null, 2));
    assert.ok(holdMs < 5000 && releaseMs < 5000 && returned);
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.log(e.message);
  process.exitCode = 1;
});
