import { review, type Menu, type Staff, type Profile } from "../lib/types";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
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
  const origin = "https://smartbriyani.vercel.app";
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
  await t.test(
    "An unpublished day shows active catalog photos without offering stock or pickup",
    async () => {
      const before: Menu = await (await request("menu", undefined)).json();
      const day = before.today;
      const first = before.foods[0];
      const hidden = before.foods[1];
      await db.put("service", { day }, { $set: { published: false } });
      await db.put("dishes", { id: hidden.id }, { $set: { active: false } });
      try {
        const catalog: Menu = await (await request("menu", day)).json();
        assert.equal(catalog.published, false);
        assert.ok(catalog.blocked);
        assert.deepEqual(catalog.slots, []);
        assert.equal(catalog.foods.length, before.foods.length - 1);
        assert.equal(catalog.foods[0].photo, first.photo);
        assert.ok(!catalog.foods.some((f) => f.id === hidden.id));
        for (const f of catalog.foods) {
          assert.ok(f.message && !f.cooking && !f.next);
          assert.equal(f.left, 0);
          assert.equal(f.opening, 0);
          assert.equal(f.pickupFrom, undefined);
          assert.deepEqual(f.possible, {});
        }
        const lines = [
          { dish: first.id, name: first.name, price: first.price, qty: 1 },
        ];
        const slot = crypto.randomUUID();
        const attempt = await request(
          "book",
          {
            day,
            lines,
            slot,
            pickup: "Test",
            idem: crypto.randomUUID(),
            revision: review(before, lines, slot, "Test"),
          },
          false,
          c2,
        );
        assert.equal(attempt.status, 409);
        assert.match((await attempt.json()).error, /Menu not published/);
      } finally {
        await db.put("dishes", { id: hidden.id }, { $set: { active: true } });
        await db.put("service", { day }, { $set: { published: true } });
      }
      const restored: Menu = await (await request("menu", day)).json();
      assert.equal(restored.published, true);
      assert.equal(restored.foods[0].left, first.left);
    },
  );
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
  await t.test(
    "Staff can add a photographed dish, plan it and take a booking beyond the initial menu",
    async () => {
      const menu = async (date?: string): Promise<Menu> =>
        (await request("menu", date)).json();
      const day = (await menu()).days[1];
      const desk = async (): Promise<Staff> =>
        (await request("workspace", day, true, admin)).json();
      const photo =
        "data:image/webp;base64," +
        readFileSync("public/food/1-small.webp").toString("base64");
      assert.equal((await request("upload", photo, false, c2)).status, 403);
      const upload = await request("upload", photo, true, admin);
      assert.equal(upload.status, 200);
      const { path } = await upload.json();
      const draft = {
        name: "New special",
        category: 4,
        sort: 7,
        prep: 15,
        price: 18000,
        photo: path,
        alt: "New special",
        description: "",
        ingredients: "",
        dietary: "",
        allergens: "",
        active: true,
        crop: 50,
        requestId: crypto.randomUUID(),
      };
      assert.equal((await request("createDish", draft, false, c2)).status, 403);
      assert.equal(
        (
          await request(
            "createDish",
            { ...draft, photo: "/api/photo/" + crypto.randomUUID() },
            true,
            admin,
          )
        ).status,
        409,
      );
      const create = () => request("createDish", draft, true, admin);
      const added = await create();
      assert.equal(added.status, 200);
      const { id } = await added.json();
      assert.equal(id, 7);
      assert.equal((await (await create()).json()).id, id);
      const m = (await desk()).menu;
      assert.equal(m.foods.length, 7);
      assert.equal(m.foods.find((f) => f.id === id)?.cooking, false);
      assert.ok(!(await menu(day)).foods.some((f) => f.id === id));
      const foods = m.foods.map((f) => ({
        id: f.id,
        cooking: true,
        paused: f.paused,
        special: f.special,
        opening: f.id === id ? 5 : f.opening,
        online_limit: f.id === id ? 5 : (f.online_limit ?? f.opening),
        pickupFrom: f.pickupFrom,
        pickupTo: f.pickupTo,
      }));
      const plan = (rows: typeof foods) =>
        request(
          "daily",
          {
            day,
            foods: rows,
            copy: false,
            publish: true,
            planRevision: m.planRevision,
          },
          true,
          admin,
        );
      assert.equal((await plan(foods.slice(0, -1))).status, 409);
      assert.equal((await plan([...foods.slice(0, -1), foods[0]])).status, 409);
      assert.equal((await plan(foods)).status, 200);
      const next = await menu(day),
        food = next.foods.find((f) => f.id === id)!;
      assert.equal(food.photo, path);
      assert.equal(food.left, 5);
      const line = { dish: id, qty: 2, price: food.price, name: food.name };
      assert.equal(
        (await request("cart", { [id]: line }, false, c2)).status,
        200,
      );
      assert.equal(
        (await request("save", { id, saved: true }, false, c2)).status,
        200,
      );
      const slot = next.slots[50].id;
      const order = await request(
        "book",
        {
          day,
          slot,
          lines: [line],
          pickup: "Test",
          idem: crypto.randomUUID(),
          revision: review(next, [line], slot, "Test"),
        },
        false,
        c2,
      );
      assert.equal(order.status, 200);
      assert.equal((await menu(day)).foods.find((f) => f.id === id)?.left, 3);
      assert.equal((await desk()).menu.foods.find((f) => f.id === id)?.due, 2);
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
