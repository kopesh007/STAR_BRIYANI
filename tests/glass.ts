import { chromium, type Page } from "playwright-core";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:3100";
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: true });
const still = async (page: Page, name: string) => {
  await page.waitForTimeout(500);
  await page.screenshot({
    path: "docs/screens/" + name + ".png",
    mask: name === "glass-receipt" ? [page.locator(".code")] : [],
    maskColor: "#30201c",
  });
};
async function check() {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const staff = await browser.newPage({
      viewport: { width: 1366, height: 768 },
    });
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const errors: string[] = [];
    for (const p of [staff, phone]) {
      p.setDefaultTimeout(12000);
      p.on("pageerror", (e) => errors.push(e.message));
      p.on("dialog", async (d) => {
        errors.push(d.type());
        await d.dismiss();
      });
    }
    // Exercise dismissals only. Never mutate store settings or customer orders.
    await staff.route(base + "/api", async (r) => {
      const { action } = r.request().postDataJSON();
      if (["auth", "me", "workspace", "menu"].includes(action))
        return r.continue();
      errors.push(action);
      await r.abort();
    });
    await phone.goto(base);
    await phone.locator(".drum").waitFor();
    await button(phone, "Sign in").tap();
    await still(phone, "glass-signin");
    await button(phone, "Close").tap();
    await phone.locator(".menu-link").tap();
    await phone.waitForTimeout(900);
    await button(phone, "Add Chicken Biryani").tap();
    await phone.locator(".floating").tap();
    await still(phone, "glass-cart");
    await button(phone, "Close").tap();
    await staff.goto(base + "/staff");
    await button(staff, "Enter demo workspace").click();
    const toggle = staff.getByRole("button", {
      name: /^(Pause|Resume) bookings$/,
    });
    await toggle.click();
    const dialog = staff.locator("dialog.glass-window");
    await dialog.waitFor();
    await still(staff, "glass-confirm");
    await staff.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await toggle.evaluate((el) => el === document.activeElement));
    await button(staff, "Record walk-in sale").click();
    await still(staff, "glass-walk");
    await button(staff, "Close").click();
    await button(staff, "Daily menu").click();
    await button(staff, "Date range").click();
    await button(staff, "Publish date range").click();
    await dialog.getByText("Publish date range?").waitFor();
    await button(staff, "Cancel").click();
    await dialog.waitFor({ state: "detached" });
    await button(staff, "Today").click();
    await staff.setViewportSize({ width: 320, height: 640 });
    await button(staff, "Record walk-in sale").click();
    assert.ok(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    );
    await button(staff, "Close").click();

    const id = "test-receipt";
    const now = Date.now();
    const receipt = {
      id,
      day: new Date(now + 86400000).toISOString().slice(0, 10),
      state: "paid",
      outcome: "paid",
      status: "Confirmed",
      code: "123456",
      ratings: {},
      currency: "INR",
      total: 22000,
      pickup: "Sample order",
      email: "guest@example.test",
      lines: [{ dish: 1, qty: 1, name: "Chicken Biryani", price: 22000 }],
      start: new Date(now + 86400000).toISOString(),
      end: new Date(now + 87300000).toISOString(),
      snapshot: {
        address: "Smart Biryani, Demo Street, Chennai",
        instructions: "Show your pickup code at the counter.",
        locale: "en-IN",
        zone: "Asia/Kolkata",
        subtotal: 22000,
        total: 22000,
        cancelBefore: 30,
      },
    };
    await phone.route(base + "/api", async (r) => {
      const { action } = r.request().postDataJSON();
      if (action === "me")
        return r.fulfill({
          json: {
            user: { id: "sample", name: "Sample", role: "customer", cart: {} },
            orders: [receipt],
            favorites: [],
          },
        });
      if (action === "menu") return r.continue();
      errors.push(action);
      await r.abort();
    });
    await phone.goto(base + "/?order=" + id);
    await phone.locator(".code").waitFor();
    await phone.waitForTimeout(1200);
    await still(phone, "glass-receipt");
    await button(phone, "Cancel order").tap();
    const question = phone.getByRole("dialog", { name: "Cancel order?" });
    await question.waitFor();
    const submit = question.getByRole("button", { name: "Cancel order" });
    assert.ok(await submit.isDisabled());
    await question.locator("textarea").fill("Change of pickup date");
    assert.ok(await submit.isEnabled());
    await still(phone, "glass-question");
    await button(phone, "Keep order").tap();
    assert.equal(await phone.locator("dialog").count(), 1);
    assert.equal(
      await phone.evaluate(() => document.body.style.overflow),
      "hidden",
    );
    await phone.keyboard.press("Escape");
    await phone.locator("dialog").waitFor({ state: "detached" });
    assert.equal(await phone.evaluate(() => document.body.style.overflow), "");
    const session = await phone.context().newCDPSession(phone);
    await session.send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-transparency", value: "reduce" },
        { name: "prefers-reduced-motion", value: "reduce" },
      ],
    });
    await button(phone, "Account").tap();
    assert.deepEqual(
      await phone.locator("dialog").evaluate((el) => {
        const css = getComputedStyle(el);
        return [css.backdropFilter, css.animationName];
      }),
      ["none", "none"],
    );
    assert.deepEqual(errors, []);
    console.log(
      "Glass confirmations, focus restoration, mobile staff sheet, nested cancellation and accessibility fallbacks passed.",
    );
  } finally {
    await browser.close();
  }
}
check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
