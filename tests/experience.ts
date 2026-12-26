import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:3100";
async function test() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const desk = await browser.newPage({
      viewport: { width: 1536, height: 940 },
    });
    const errors: string[] = [];
    for (const p of [desk, phone]) {
      p.setDefaultTimeout(12000);
      p.on("pageerror", (e) => errors.push(e.message));
      await p.routeWebSocket(/webpack-hmr/, () => {});
    }
    const shot = async (name: string) =>
      phone.screenshot({ path: "docs/screens/" + name + ".png" });
    const tap = async (name: string) =>
      phone.getByRole("button", { name, exact: true }).tap();
    await Promise.all([
      phone.goto(base, { timeout: 60000 }),
      desk.goto(base, { timeout: 60000 }),
    ]);
    await phone.waitForTimeout(1100);
    for (const page of [desk, phone])
      assert.ok(
        await page
          .locator("#menu")
          .evaluate((el) => el.getBoundingClientRect().top >= innerHeight - 1),
      );
    assert.ok(
      await phone
        .locator(".wave")
        .evaluate((el) => el.getBoundingClientRect().top >= innerHeight),
    );
    assert.ok(
      await desk
        .locator(".wave")
        .evaluate((el) => el.getBoundingClientRect().top < innerHeight),
    );
    await shot("phone-landing");
    await phone.locator(".hero-links a").tap();
    await phone.waitForFunction(() => {
      const wave = document.querySelector(".wave")!.getBoundingClientRect();
      return (
        Math.abs(wave.top) < 1 &&
        document.querySelector("#menu")!.getBoundingClientRect().top >=
          wave.bottom - 1
      );
    });
    await desk.screenshot({ path: "docs/screens/wide.png" });
    await desk
      .getByRole("button", { name: "Pickup times", exact: true })
      .click();
    await desk.locator(".time-picker").waitFor();
    await desk
      .getByRole("dialog")
      .screenshot({ path: "docs/screens/picker.png" });
    await desk.goto(base + "/staff");
    await desk.getByText("Enter demo workspace").click();
    await desk.getByText("Daily menu", { exact: true }).click();
    await desk.getByText("Date range", { exact: true }).click();
    await desk
      .getByLabel("Through", { exact: true })
      .fill(new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 10));
    await desk.getByLabel("Chicken Biryani Fri").click();
    await desk.getByLabel("Total prepared").first().fill("1000");
    await desk.getByLabel("Online parcels").first().fill("300");
    await desk.screenshot({ path: "docs/screens/planner.png" });
    await desk.setViewportSize({ width: 390, height: 844 });
    assert.equal(
      await desk.evaluate(() => document.documentElement.scrollWidth),
      390,
    );
    await desk.screenshot({ path: "docs/screens/planner-mobile.png" });
    await phone.locator("#menu").scrollIntoViewIfNeeded();
    await phone.evaluate(() =>
      document.querySelector("#menu")?.scrollIntoView({ behavior: "instant" }),
    );
    await phone.waitForTimeout(600);
    await shot("phone-drum");
    assert.equal(await phone.locator(".photo canvas").count(), 0);
    await tap("Details for Chicken Biryani");
    await phone.waitForTimeout(700);
    await shot("phone-details");
    await tap("Close");
    await tap("Next card");
    await phone.waitForTimeout(680);
    await phone
      .getByText("Chicken Fried Rice", { exact: true })
      .first()
      .waitFor();
    const session = await phone.context().newCDPSession(phone);
    const rect = (await phone
      .locator(".drum-face:not([inert]) .dish-open")
      .boundingBox())!;
    const y = rect.y + rect.height / 2;
    for (let i = 0; i < 8; i++) {
      await session.send("Input.dispatchTouchEvent", {
        type: i ? "touchMove" : "touchStart",
        touchPoints: [{ x: 80 + i * 25, y }],
      });
      if (i === 5) await shot("drum-swipe");
      await phone.waitForTimeout(28);
    }
    await phone.waitForTimeout(110);
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await session.detach();
    await phone.waitForTimeout(600);
    assert.equal(await phone.locator("dialog").count(), 0);
    const activeName = () =>
      phone.locator(".drum-face:not([inert]) .dish-name").innerText();
    assert.equal(await activeName(), "Chicken Biryani");
    await tap("Previous card");
    await phone.waitForTimeout(520);
    assert.equal(await activeName(), "Seashell Noodles");
    await tap("Next card");
    await tap("Previous card");
    await phone.waitForTimeout(550);
    assert.equal(await activeName(), "Seashell Noodles");
    await phone.emulateMedia({ reducedMotion: "reduce" });
    await phone.getByRole("button", { name: "Next card" }).press("ArrowRight");
    assert.equal(await activeName(), "Chicken Biryani");
    await tap("Noodles");
    await tap("Next card");
    assert.equal(await activeName(), "Seashell Noodles");
    await tap("Biryani");
    assert.equal(await phone.locator(".drum-nav").count(), 0);
    await tap("All");
    await phone.emulateMedia({ reducedMotion: "no-preference" });
    await tap("Add Chicken Biryani");
    await phone.waitForTimeout(280);
    await shot("phone-added");
    await phone.locator(".floating").tap();
    await tap("Choose pickup time");
    const count = await phone.locator(".slot-list button").count();
    assert.ok(count <= 6 && count > 0);
    await tap("Next pickup hour");
    await phone.locator(".slot-list button:enabled").first().tap();
    await phone.waitForTimeout(250);
    await shot("phone-picker");
    assert.equal(
      await phone
        .getByRole("button", { name: "Sign in to continue" })
        .isEnabled(),
      true,
    );
    assert.deepEqual(errors, []);
    console.log(
      "Passed mobile drum swipe, details, Add, compact picker, desktop landing and staff planner layout.",
    );
  } finally {
    await browser.close();
  }
}
test().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
