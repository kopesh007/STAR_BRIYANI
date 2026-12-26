import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { demoAccess, menuTunnelHost } from "../lib/demo-preview";

// Uses local fixtures only. Never opens a public tunnel or changes the menu.
async function verify() {
  const host = "preview-test.ngrok-free.dev";
  const origin = "https://" + host;
  Object.assign(process.env, {
    STAR_MENU_PREVIEW_HOST: host,
    STAR_MODE: "demo",
    STAR_LOCAL: "loopback",
    NODE_ENV: "development",
  });
  assert.equal(menuTunnelHost(), host);
  assert.equal(demoAccess(host, origin), "menu");
  assert.equal(demoAccess(host, "http://127.0.0.1:3100"), "deny");
  assert.equal(demoAccess("127.0.0.1:3100", origin), "deny");
  assert.equal(demoAccess("127.0.0.1:3100", "http://127.0.0.1:3100"), "local");
  assert.equal(demoAccess(host, null), "deny");
  assert.equal(demoAccess(host, "http://" + host), "deny");
  assert.equal(
    demoAccess("unlisted.ngrok-free.dev", "https://unlisted.ngrok-free.dev"),
    "deny",
  );
  process.env.STAR_MENU_PREVIEW_HOST = "*.ngrok-free.dev";
  assert.equal(menuTunnelHost(), "");
  process.env.STAR_MENU_PREVIEW_HOST = host;
  Object.assign(process.env, { NODE_ENV: "production" });
  assert.equal(menuTunnelHost(), "");

  const base = "http://127.0.0.1:3100";
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      javaScriptEnabled: false,
    });
    const res = await phone.request.post(base + "/api", {
      headers: { Origin: base },
      data: { action: "menu" },
    });
    assert.equal(res.status(), 200);
    const menu = await res.json();
    assert.ok(menu.foods.length, "Publish a test menu to check the fallback.");
    await phone.goto(base);
    assert.equal(
      await phone.locator("#menu article:visible").count(),
      menu.foods.length,
    );
    const staff = await browser.newPage();
    await staff.goto(base + "/staff");
    await staff.getByText("Enter demo workspace").waitFor();
    console.log(
      "Preview origin checks passed. Local staff sign-in and mobile cards without JavaScript are visible.",
    );
  } finally {
    await browser.close();
  }
}
verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
