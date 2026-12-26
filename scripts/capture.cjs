const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({ channel: "chrome", headless: true });
  const p = await b.newPage();
  p.on("pageerror", (e) => console.log(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 500));
  });
  await p.goto("http://127.0.0.1:3100/", { timeout: 90000 });
  await p.waitForTimeout(1200);
  console.log((await p.locator("body").innerText()).slice(0, 480));
  for (const width of [1440, 390, 1024, 768, 320]) {
    await p.setViewportSize({ width, height: width < 500 ? 844 : 970 });
    await p.waitForTimeout(700);
    await p.screenshot({ path: ".local/" + width + ".png" });
  }
  await b.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
