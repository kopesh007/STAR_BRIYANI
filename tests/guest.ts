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
      const p = await db.one(
        "insert into profiles(id,email,name) values($1,$2,'Browser test') returning *",
        [id, "browser-" + id.slice(0, 8) + "@example.test"],
      );
      await db.q(
        "insert into sessions(token,person,mfa,expires) values($1,$2,false,now()+interval '10 minutes')",
        [db.digest(token), id],
      );
      return p;
    });
    await page
      .context()
      .addCookies([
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
