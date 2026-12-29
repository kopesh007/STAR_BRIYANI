import { isolatedGuest } from "./guest";
import { chromium, type Page } from "playwright-core";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
const base = "http://127.0.0.1:3100";
const dir = "docs/screens";
const widths = [320, 390, 430, 768, 1024, 1440];
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
async function screens(p: Page, group: string) {
  for (const width of widths) {
    await p.setViewportSize({ width, height: width < 500 ? 844 : 940 });
    await p.waitForTimeout(420);
    const overflow = await p.evaluate(
      () => document.documentElement.scrollWidth > innerWidth + 1,
    );
    assert.equal(overflow, false, group + " overflows at " + width);
    await p.screenshot({ path: dir + "/" + group + "-" + width + ".png" });
  }
}
async function run() {
  mkdirSync(dir, { recursive: true });
  const b = await chromium.launch({ channel: "chrome", headless: true });
  const p = await b.newPage({
    viewport: { width: 1440, height: 940 },
    timezoneId: "America/New_York",
  });
  const staff = await b.newPage({ viewport: { width: 1440, height: 940 } });
  await isolatedGuest(p);
  const errors: string[] = [];
  for (const page of [p, staff]) {
    await page.routeWebSocket(/webpack-hmr/, () => {});
    page.setDefaultTimeout(12000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 400) console.log("HTTP", r.url(), r.status());
    });
  }
  try {
    await Promise.all([
      p.goto(base, { timeout: 60000 }),
      staff.goto(base + "/staff", { timeout: 60000 }),
    ]);
    await button(staff, "Enter demo workspace").click();
    await staff.getByText("Portions due", { exact: true }).waitFor();
    await p.waitForTimeout(1000);
    await screens(p, "store");
    await screens(staff, "staff");
    console.log("All viewport widths fit");
    await p.goto(base + "/?cards=classic");
    const card = p.locator("article").first();
    await card.scrollIntoViewIfNeeded();
    await card.screenshot({ path: dir + "/glass.png" });
    await card.locator(".photo").hover();
    await p.waitForTimeout(500);
    await card.screenshot({ path: dir + "/reveal.png" });
    await p.mouse.move(2, 2);
    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.waitForTimeout(400);
    await card.screenshot({ path: dir + "/fallback.png" });
    await p.goto(base);
    await button(p, "Noodles").click();
    assert.equal(await p.locator("article").count(), 2);
    await button(p, "All").click();
    await button(p, "Add Chicken Biryani").click();
    await p.reload();
    await p.locator(".floating").waitFor();
    await p.locator(".floating").click();
    const dialog = p.getByRole("dialog");
    await dialog.screenshot({ path: dir + "/cart.png" });
    await button(p, "Choose pickup time").click();
    await p.locator(".slot-list button:enabled").first().click();
    await button(p, "Sign in to continue").click();
    await dialog.screenshot({ path: dir + "/signin.png" });
    await button(p, "Continue as demo guest").click();
    await p.getByLabel("Pickup name").fill("Demo pickup");
    console.log("Authenticated with cart intact");
    await dialog.getByRole("button", { name: /Pay .* & book/ }).click();
    await button(p, "Complete test payment").waitFor();
    await dialog.screenshot({ path: dir + "/test-payment.png" });
    assert.equal(await p.locator(".printer").count(), 0);
    await p.emulateMedia({ reducedMotion: "no-preference" });
    await button(p, "Complete test payment").click();
    await p.locator(".code").waitFor();
    await p.locator(".paper-feed").waitFor();
    await p.waitForTimeout(1200);
    const code = await p.locator(".code").innerText();
    assert.ok(code.length >= 4);
    const id = await dialog
      .getByText(/SB-[0-9A-F]+/)
      .first()
      .innerText();
    const ref = id.split(" ")[0];
    await dialog.screenshot({
      path: dir + "/confirmation.png",
      maskColor: "#30201c",
      mask: [p.locator(".code")],
    });
    await p.setViewportSize({ width: 390, height: 844 });
    await p.waitForTimeout(250);
    await p.screenshot({
      path: dir + "/phone-receipt.png",
      mask: [p.locator(".code")],
      maskColor: "#30201c",
    });
    const save = button(p, "Save receipt");
    assert.equal(await save.count(), 0);
    await p.evaluate(() => {
      Object.defineProperties(navigator, {
        canShare: { configurable: true, value: () => true },
        share: {
          configurable: true,
          value: () => {
            throw new Error("Save receipt should start a download directly");
          },
        },
      });
    });
    await button(p, "Tear off").click();
    await p.locator(".pickup-slip.detached").waitFor();
    await p.waitForTimeout(530);
    assert.equal(await p.locator(".code").innerText(), code);
    const [image] = await Promise.all([
      p.waitForEvent("download"),
      save.click(),
    ]);
    assert.equal(image.suggestedFilename(), "smart-biryani-" + ref + ".png");
    assert.equal(await image.failure(), null);
    await button(p, "Replay").click();
    assert.equal(await save.count(), 0);
    await p.waitForTimeout(1150);
    assert.equal(await p.locator(".code").innerText(), code);
    await p.setViewportSize({ width: 1440, height: 940 });
    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.reload();
    await p.locator(".code").waitFor();
    assert.equal(await p.locator(".code").innerText(), code);
    assert.equal(
      await p
        .locator(".paper-feed")
        .evaluate((el) => getComputedStyle(el).animationName),
      "none",
    );
    console.log("Test receipt recovered after reload");
    const date = (await p.locator("main select").count())
      ? await p.locator("main select").first().inputValue()
      : null;
    if (date) await staff.getByLabel("Service date").fill(date);
    await button(staff, "Kitchen").click();
    const order = staff.locator(".tickets section").filter({ hasText: ref });
    assert.equal(
      await order.locator(".order-identity bdi").innerText(),
      "Demo pickup",
    );
    assert.equal(await order.locator(".order-identity small").innerText(), ref);
    await order.getByText("Start preparing").click();
    await order.getByText("Mark ready").click();
    await order.getByLabel("Pickup code").fill(code);
    await staff.screenshot({
      path: dir + "/kitchen.png",
      maskColor: "#30201c",
      mask: [order.getByLabel("Pickup code")],
    });
    await order.getByText("Verify & collect").click();
    await order.waitFor({ state: "hidden" });
    await dialog.getByRole("heading", { name: "Collected" }).waitFor();
    assert.equal(await p.locator(".code").count(), 0);
    await button(p, "Rate Chicken Biryani 5 stars").click();
    await button(staff, "Reports").click();
    if (date) await staff.getByLabel("Through").fill(date);
    await button(staff, "Run reports").click();
    await staff.getByText("reconciliation", { exact: true }).waitFor();
    await staff.screenshot({ path: dir + "/reports.png", fullPage: true });
    console.log("Counter handoff, customer progress and reports verified");
    await button(p, "Close").click();
    await p.setViewportSize({ width: 390, height: 844 });
    await p.evaluate(() => scrollTo(0, 0));
    await p.waitForTimeout(400);
    await button(p, "Next dish").click();
    await button(p, "Previous dish").click();
    const touch = await b.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await touch.routeWebSocket(/webpack-hmr/, () => {});
    await touch.goto(base);
    await touch.waitForTimeout(1000);
    await button(touch, "Details for Chicken Biryani").tap();
    await button(touch, "Close").tap();
    await button(touch, "Add Chicken Biryani").tap();
    await touch.locator(".floating").waitFor();
    await touch.context().setOffline(true);
    await touch.getByText("Checking availability").first().waitFor();
    await touch.context().setOffline(false);
    await touch
      .getByText("Checking availability")
      .first()
      .waitFor({ state: "hidden" });
    console.log("Mobile taps and offline recovery verified");
    assert.deepEqual(errors, []);
  } catch (e) {
    for (const [page, k] of [
      [p, "store"],
      [staff, "staff"],
    ] as const) {
      console.log(
        (await page.locator("body").innerText())
          .slice(-750)
          .replace(/\b\d{6}\b/g, "[redacted]"),
      );
      await page.screenshot({ path: ".local/error-" + k + ".png" });
    }
    throw e;
  } finally {
    await b.close();
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
