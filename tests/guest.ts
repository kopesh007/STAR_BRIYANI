import type { Page } from "playwright-core";
import { createRequire } from "node:module";
import { randomUUID, randomBytes } from "node:crypto";
// Keep the operator's shared local demo cart separate from browser runs.
// Only the demo email exchange is stubbed. All reads and writes use real sessions.
export async function isolatedGuest(page: Page) {
  createRequire(process.cwd() + "/package.json")("./scripts/local.cjs")();
  const db = await import("../lib/db");
  if (!db.demo) throw new Error("Local demo only");
  await page.route("http://127.0.0.1:3100/api", async (route) => {
    const body = route.request().postDataJSON();
    if (body?.action !== "auth" || body.data !== "guest")
      return route.continue();
    const token = randomBytes(32).toString("hex");
    const user = await db.tx(async () => {
      const id = randomUUID();
      const p = {
        id,
        email: "browser-" + id.slice(0, 8) + "@example.test",
        name: "Browser test",
        cart: {},
        role: "customer",
      };
      await db.insert("profiles", p);
      await db.insert("sessions", {
        token: db.digest(token),
        person: id,
        mfa: false,
        expires: db.now(600000),
        purge: new Date(Date.now() + 600000),
      });
      return p;
    });
    await db.client().close();
    await page.context().addCookies([
      {
        url: "http://127.0.0.1:3100",
        name: "star_session",
        value: token,
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);
    await route.fulfill({ status: 200, json: { user } });
  });
}
