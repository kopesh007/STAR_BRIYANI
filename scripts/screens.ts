import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
async function capture() {
  const dir = "docs/screens/";
  await mkdir(dir, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    for (const mobile of [false, true]) {
      const width = mobile ? 390 : 1440,
        height = mobile ? 844 : 900;
      const prefix = dir + (mobile ? "mobile" : "windows");
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile: mobile,
        hasTouch: mobile,
      });
      await page.goto("http://127.0.0.1:3100/", { timeout: 60000 });
      const menu = page.locator("#menu");
      await menu.waitFor();
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(1400);
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      assert.equal(await menu.getAttribute("data-cards"), "glass");
      console.log(prefix, await menu.boundingBox());
      await page.screenshot({ path: prefix + "-home.png" });
      await menu.evaluate((el) => el.scrollIntoView({ behavior: "instant" }));
      await page.waitForTimeout(1200);
      await page.screenshot({ path: prefix + "-menu.png" });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
capture().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
