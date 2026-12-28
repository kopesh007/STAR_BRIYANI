import { review, type Menu, type Staff, type Profile } from "../lib/types";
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

  await t.test(
    "Only eligible online slots, immediate kitchen bookings and safe handoff",
    async () => {
      const menu = async (day?: string): Promise<Menu> =>
        (await request("menu", day)).json();
      const day = (await menu()).days[1];
      const desk = async (): Promise<Staff> =>
        (await request("workspace", day, true, admin)).json();
      const summary = async () =>
        (await request("sales", { start: day, end: day }, true, admin)).json();
      assert.equal(
        (await request("sales", { start: day, end: day }, false, c2)).status,
        403,
      );
      const dashboard = async (stamp = "") =>
        (await request("dashboard", { date: day, stamp }, true, admin)).json();
      const poll = await dashboard();
      assert.equal(poll.desk.menu.day, day);
      assert.equal(poll.desk.menu.slots.length, 0);
      const nextPoll = await dashboard(poll.stamp);
      // A minute boundary can legitimately refresh the clock.
      if (!nextPoll.unchanged)
        assert.equal((await dashboard(nextPoll.stamp)).unchanged, true);
      const update = async (id: string, action: string, extra = {}) =>
        request("change", { id, action, ...extra }, true, admin);
      const initial = (await desk()).menu;
      assert.equal(
        (
          await request(
            "settings",
            {
              ...initial.settings,
              open: "12:00",
              close: "12:05",
              interval: 15,
            },
            true,
            admin,
          )
        ).status,
        409,
      );
      let planRevision = initial.planRevision;
      const foods = initial.foods.map((f) => ({
        id: f.id,
        opening: 500,
        online_limit: f.id === 3 ? 1 : 500,
        cooking: true,
        paused: false,
        special: false,
        pickupFrom: f.id === 2 ? "12:30" : "12:00",
        pickupTo: f.id === 1 ? "13:00" : "14:00",
      }));
      const save = () =>
        request(
          "daily",
          { day, foods, copy: false, publish: true, planRevision },
          true,
          admin,
        );
      foods[0].pickupTo = "11:00";
      assert.equal((await save()).status, 409);
      foods[0].pickupTo = "13:00";
      const saved = await save();
      assert.equal(saved.status, 200);
      foods[0].special = true;
      const stale = await save();
      assert.equal(stale.status, 409);
      assert.match((await stale.json()).error, /menu has changed/);
      const current = (await desk()).menu;
      assert.equal(current.foods[0].special, false);
      planRevision = (await saved.json()).planRevision;
      assert.equal(planRevision, current.planRevision);
      assert.equal((await request("move", {}, true, admin)).status, 403);
      const m = await menu(day);
      function payload(index: number, ids = [1, 2]) {
        const lines = ids.map((id) => {
          const d = m.foods.find((f) => f.id === id)!;
          return {
            dish: id,
            name: d.name,
            price: d.price,
            qty: id === 1 ? 3 : 1,
          };
        });
        const slot = m.slots[index].id;
        return {
          day,
          slot,
          lines,
          idem: crypto.randomUUID(),
          pickup: "Test",
          revision: review(m, lines, slot, "Test"),
        };
      }
      assert.equal((await request("book", payload(48), false, c2)).status, 409);
      assert.equal((await request("book", payload(52), false, c2)).status, 409);
      assert.equal((await menu(day)).foods[0].left, 500);
      const body = payload(50);
      const book = async () => request("book", body, false, c2);
      const confirmed = await book();
      assert.equal(confirmed.status, 200);
      const { id } = await confirmed.json();
      assert.equal((await (await book()).json()).id, id);
      assert.equal((await dashboard(poll.stamp)).desk.tickets.length, 1);
      const awaiting = await summary();
      assert.deepEqual(awaiting[0], {
        dish: 1,
        pending: 3,
        sold: 0,
        cancelled: 0,
        missed: 0,
      });
      const after = await menu(day);
      assert.deepEqual(
        after.foods.slice(0, 2).map((f) => f.left),
        [497, 499],
      );
      foods[0].pickupFrom = "12:45";
      const invalid = await save();
      assert.equal(invalid.status, 409);
      assert.match((await invalid.json()).error, /active booking/);
      foods[0].pickupFrom = "12:00";
      foods[0].cooking = false;
      assert.equal((await save()).status, 409);
      foods[0].cooking = true;
      foods[0].paused = true;
      assert.equal((await save()).status, 200);
      const ws = await desk();
      assert.equal(ws.menu.foods[0].paused, true);
      assert.equal(ws.menu.foods[0].pickupFrom, "12:00");
      assert.equal(ws.tickets[0].outcome, "unpaid");
      assert.equal(ws.tickets[0].status, "Confirmed");
      assert.equal(ws.tickets[0].code, undefined);
      assert.equal(ws.tickets[0].start, m.slots[50].start);
      assert.equal(ws.upcoming?.[0].count, 1);
      assert.equal(ws.menu.foods[0].due, 3);
      const profile: Profile = await (
        await request("me", {}, false, c2)
      ).json();
      const code = profile.orders[0].code;
      assert.match(code, /^\d{6}$/);
      assert.equal((await update(id, "Preparing")).status, 200);
      assert.equal((await update(id, "Ready for pickup")).status, 200);
      assert.equal(
        (await update(id, "Collected", { code: "bad" })).status,
        409,
      );
      assert.equal((await update(id, "Collected", { code })).status, 200);
      assert.equal((await update(id, "Collected", { code })).status, 409);
      assert.equal((await desk()).menu.foods[0].due, 0);
      const race = await Promise.all(
        [1, 2].map(() => request("book", payload(51, [3]), false, c2)),
      );
      assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
      const last = await race.find((r) => r.ok)!.json();
      assert.equal((await menu(day)).foods[2].left, 0);
      assert.equal(
        (
          await update(last.id, "Cancelled", {
            confirmed: true,
            reason: "Customer cancelled",
          })
        ).status,
        200,
      );
      assert.equal((await menu(day)).foods[2].left, 1);
      assert.equal(
        (
          await update(last.id, "Refund", {
            confirmed: true,
            reason: "No payment",
          })
        ).status,
        409,
      );
      for (const name of ["payments", "refunds", "outbox", "movements"])
        assert.equal(await db.collection(name).countDocuments(), 0);
      const report = await (
        await request("reports", { start: day, end: day }, true, admin)
      ).json();
      const future = await summary();
      assert.equal(future.length, 3); // Unbooked dishes scheduled only for tomorrow aren't poor sellers.
      const todayOnly = await (
        await request(
          "sales",
          { start: initial.today, end: initial.today },
          true,
          admin,
        )
      ).json();
      assert.equal(todayOnly.length, 6);
      assert.ok(todayOnly.every((r: { sold: number }) => r.sold === 0));
      const ranking = await (
        await request("sales", { start: initial.today, end: day }, true, admin)
      ).json();
      assert.equal(ranking.length, 6);
      assert.deepEqual(
        ranking.map((r: { sold: number }) => r.sold),
        [3, 1, 0, 0, 0, 0],
      );
      assert.equal(ranking[2].cancelled, 1);
      assert.equal(ranking[0].pending, 0);
      assert.equal(report.orders.length, 2);
      assert.equal(report.portions[0].collected, 3);
    },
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
