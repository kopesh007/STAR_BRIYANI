import { test } from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
test("Vercel browsing initializes only the sample catalog and rejects private actions", async (t) => {
  const rs = await MongoMemoryReplSet.create({
    binary: { version: "8.2.11" },
    replSet: { count: 1 },
  });
  Object.assign(process.env, {
    VERCEL: "1",
    MONGODB_URI: rs.getUri(),
    MONGODB_DB: "star_biryani",
  });
  delete process.env.APP_URL;
  delete process.env.STAR_MODE;
  const { hostedConfig, hosting, previewOrigin } =
    await import("../lib/hosting");
  const db = await import("../lib/db");
  t.after(async () => {
    await db.client().close();
    await rs.stop();
  });
  assert.equal(hosting.preview, true);
  const base = {
    VERCEL: "1",
    STAR_MODE: "staging",
    MONGODB_DB: "star_biryani_demo",
  };
  assert.equal(hostedConfig(base).preview, true);
  assert.equal(hostedConfig({ ...base, STAR_MODE: "live" }).preview, false);
  assert.equal(
    hostedConfig({ ...base, MONGODB_DB: "star_biryani_live" }).preview,
    false,
  );
  assert.equal(hostedConfig({ ...base, VERCEL: "0" }).preview, false);
  assert.equal(
    hostedConfig({
      ...base,
      MONGODB_DB: "star_biryani_staging",
      APP_URL: "https://shop.example",
    }).preview,
    false,
  );
  assert.equal(previewOrigin("shop.example", "https://other.example"), false);
  const { POST } = await import("../app/api/route");
  const { NextRequest } = await import("next/server");
  const post = (action: string, origin = "https://shop.example") =>
    POST(
      new NextRequest("https://shop.example/api", {
        method: "POST",
        headers: {
          Host: "shop.example",
          Origin: origin,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ action }),
      }),
    );
  for (const action of [
    "me",
    "auth",
    "workspace",
    "hold",
    "resolve",
    "upload",
    "move",
  ])
    assert.equal((await post(action)).status, 403);
  assert.equal((await post("menu", "https://other.example")).status, 403);
  const r = await post("menu");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).foods.length, 6);
  const { GET } = await import("../app/api/health/route");
  assert.equal((await GET()).status, 200);
  assert.equal(await db.collection("menu_preview").countDocuments(), 1);
  assert.equal(await db.collection("profiles").countDocuments(), 0);
  await assert.rejects(
    db.tx(async () => true),
    /preview only/,
  );
});
