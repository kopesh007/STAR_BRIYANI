import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { TOTP, Secret } from "otpauth";
import { setup } from "./mongo";

test("Real identities on a separate hosted database", async (t) => {
  process.env.STAR_AUTH_KEY = randomBytes(32).toString("base64url");
  process.env.VERCEL = "1";
  process.env.VERCEL_ENV = "production";
  const db = await setup(t, "demo");
  assert.equal(db.mode, "hosted");
  assert.equal(db.demo, false);
  const { migrate } = await import("../scripts/migrate");
  await migrate();
  assert.equal(await db.collection("profiles").countDocuments(), 0);
  const { POST } = await import("../app/api/route");
  const origin = "https://starbriyani.vercel.app";
  function request(
    action: string,
    data: unknown,
    staff = false,
    cookie = "",
    site = origin,
  ) {
    return POST(
      new NextRequest(origin + "/api", {
        method: "POST",
        headers: {
          host: new URL(origin).host,
          origin: site,
          "content-type": "application/json",
          "x-star-view": staff ? "staff" : "store",
          cookie,
        },
        body: JSON.stringify({ action, data }),
      }),
    );
  }
  const pass = randomBytes(18).toString("hex"),
    email = "customer@example.test";
  const login = { email, password: pass, method: "login" };
  const registered = await request("auth", {
    ...login,
    method: "register",
    name: "Customer",
    role: "owner",
  });
  assert.equal(registered.status, 200);
  const { recovery } = await registered.json();
  const cookie = registered.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  const customer = cookie.split(";")[0];
  const me = await (await request("me", {}, false, customer)).json();
  assert.equal(me.user.role, "customer");
  assert.equal(me.user.password, undefined);
  assert.equal((await request("auth", login, true)).status, 401);
  assert.equal(
    (await request("workspace", undefined, false, customer)).status,
    403,
  );
  assert.equal(
    (
      await request(
        "workspace",
        undefined,
        true,
        customer.replace("star_session", "star_staff"),
      )
    ).status,
    401,
  );
  assert.equal((await request("hold", {}, false, customer)).status, 403);
  assert.equal(
    (await request("auth", login, false, "", "https://other.example")).status,
    403,
  );
  assert.equal(
    (await request("save", { id: 1, saved: true }, false, customer)).status,
    200,
  );
  const reset = { ...login, method: "reset", password: pass + "new", recovery };
  assert.equal((await request("auth", reset)).status, 200);
  assert.equal((await request("auth", reset)).status, 401);
  assert.equal((await request("auth", login)).status, 401);
  assert.equal(
    (await (await request("me", {}, false, customer)).json()).user,
    null,
  );
  const customerLogin = await request("auth", {
    ...login,
    password: reset.password,
  });
  assert.equal(customerLogin.status, 200);
  const c2 = customerLogin.headers.get("set-cookie")!.split(";")[0];
  assert.deepEqual(
    (await (await request("me", {}, false, c2)).json()).favorites,
    [1],
  );
  const invite = randomBytes(24).toString("hex");
  await db.put(
    "installation",
    { mode: "hosted" },
    { $set: { invite: db.digest(invite), inviteExpires: db.now(60000) } },
  );
  const secret = new Secret({ size: 20 }),
    factor = new TOTP({ secret });
  const owner = {
    method: "setup",
    invite,
    secret: secret.base32,
    otp: factor.generate(),
    email: "owner@example.test",
    password: pass,
  };
  assert.equal((await request("auth", owner)).status, 403);
  assert.equal(
    (await request("auth", { ...owner, invite: "wrong" + invite }, true))
      .status,
    403,
  );
  const created = await request("auth", owner, true);
  assert.equal(created.status, 200);
  const admin = created.headers.get("set-cookie")!.split(";")[0];
  assert.equal(
    (await request("workspace", undefined, true, admin)).status,
    200,
  );
  assert.equal(
    (await request("auth", { ...owner, email: "another@example.test" }, true))
      .status,
    403,
  );
  assert.equal((await request("logout", {}, true, admin)).status, 200);
  assert.equal(
    (await request("workspace", undefined, true, admin)).status,
    401,
  );
  const adminLogin = { ...login, email: owner.email };
  assert.equal(
    (await (await request("auth", adminLogin, true)).json()).otp,
    true,
  );
  assert.equal(
    (await request("auth", { ...adminLogin, otp: owner.otp }, true)).status,
    401,
  );
  const otp = factor.generate({ timestamp: Date.now() + 30000 });
  assert.equal(
    (await request("auth", { ...adminLogin, otp }, true)).status,
    200,
  );
  assert.equal((await request("auth", "owner", true)).status, 400);
});
