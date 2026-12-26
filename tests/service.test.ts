import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Pool } from "pg";
import { review, type Person, type Menu } from "../lib/types";
test("PostgreSQL booking and stock contract", async (t) => {
  createRequire(process.cwd() + "/package.json")("./scripts/local.cjs")();
  const schema = "test_" + Date.now();
  const setup = new Pool({ connectionString: process.env.DATABASE_URL });
  await setup.query("create schema " + schema);
  process.env.DATABASE_URL += "?options=-csearch_path%3D" + schema;
  const db = await import("../lib/db");
  t.after(async () => {
    await db.pool.end();
    await setup.query("drop schema " + schema + " cascade");
    await setup.end();
  });
  const { migrate } = await import("../scripts/migrate");
  const { readMenu, track } = await import("../lib/menu");
  const { hold, attempt, capture, change, tickets } =
    await import("../lib/orders");
  const { move, manage, workspace } = await import("../lib/staff");
  const { simulate, tick } = await import("../lib/gateway");
  await migrate();
  const [owner] = await db.q<Person>(
    "select * from profiles where role='owner'",
  );
  const customers = await db.q<Person>(
    "insert into profiles(id,email) select gen_random_uuid(),i||'@test.invalid' from generate_series(1,16) i returning *",
  );
  const date = (await readMenu()).days[1],
    menu = () => readMenu(date, true);
  const build = (m: Menu, qty = 1, dish = 1, slot = m.slots[4]) => {
    const d = m.foods.find((d) => d.id === dish)!;
    const lines = [{ dish, qty, name: d.name, price: d.price }];
    return {
      idem: crypto.randomUUID(),
      slot: slot.id,
      day: m.day,
      pickup: "Test",
      lines,
      revision: review(m, lines, slot.id, "Test"),
    };
  };
  const sale = (n: number, kind = "waste", dish = 1) =>
    move(owner, {
      day: date,
      dish,
      qty: n,
      reason: "Test movement",
      external: crypto.randomUUID(),
      kind,
    });
  const pay = async (key: string) => {
    await db.q("update attempts set provider='demo_'||id where id=$1", [key]);
    await simulate(key, "pay");
  };
  await t.test("empty reports", async () => {
    const r = await (
      await import("../lib/reports")
    ).reports({ start: date, end: date });
    assert.equal(r.money.length, 0);
    assert.equal(r.dishes[0].rating, "No ratings yet");
  });
  await t.test(
    "20 minus 6, 1, 8 and 2 leaves 3, payment preserves sellable count",
    async () => {
      await db.q("update offerings set opening=20 where dish=1 and day=$1", [
        date,
      ]);
      await db.q(
        "insert into movements(day,dish,kind,qty,reason) values($1,1,'walk',-6,'Counter')",
        [date],
      );
      await sale(1);
      const key = await hold(customers[0], build(await menu(), 8));
      await pay(key);
      const request = build(await menu(), 2);
      const second = await hold(customers[1], request);
      assert.equal(await hold(customers[1], request), second);
      await assert.rejects(hold(customers[1], { ...request, pickup: "new" }));
      assert.equal((await menu()).foods[0].left, 3);
      await assert.rejects(sale(4), /Protected/);
      await pay(second);
      assert.equal((await menu()).foods[0].left, 3);
    },
  );
  await t.test(
    "last portion, atomic multi-line conflict and forged price",
    async () => {
      await sale(2);
      const m = await menu();
      const result = await Promise.allSettled(
        customers.slice(2, 4).map((p) => hold(p, build(m))),
      );
      assert.equal(result.filter((x) => x.status === "fulfilled").length, 1);
      assert.equal((await menu()).foods[0].left, 0);
      const multi = build(m, 1, 2);
      multi.lines.push(...build(m).lines);
      multi.revision = review(m, multi.lines, multi.slot, "Test");
      await assert.rejects(hold(customers[4], multi), /sold out/);
      assert.equal((await menu()).foods[1].held, 0);
      const bad = build(m, 1, 2);
      bad.lines[0].price = 1;
      await assert.rejects(hold(customers[4], bad));
      await assert.rejects(hold(customers[4], build(m, -1, 2)));
    },
  );
  await t.test(
    "expiry once, late capture refund and duplicate events",
    async () => {
      const a = await db.one<{ id: string }>(
        "select id from attempts where state='held'",
      );
      await db.q(
        "update attempts set provider='demo_'||id, expires=now()-interval '1 second' where id=$1",
        [a.id],
      );
      await tick();
      await tick();
      const old = await attempt(a.id);
      assert.equal(old.state, "released");
      assert.equal((await menu()).foods[0].left, 1);
      const p = {
        attempt: a.id,
        session: old.provider,
        reference: "late",
        captured: Date.now(),
        currency: old.currency,
        amount: old.total,
      };
      await assert.rejects(capture({ ...p, amount: 7 }));
      await capture(p);
      await capture(p);
      await tick();
      assert.equal((await tickets("a.id=$1", [a.id]))[0].refund, "refunded");
      assert.equal((await menu()).foods[0].left, 1);
    },
  );
  await t.test("last window, future batch and role boundaries", async () => {
    const m = await menu();
    await db.q("update slots set orders=1 where id=$1", [m.slots[9].id]);
    const r = await Promise.allSettled(
      customers.slice(5, 7).map((p) => hold(p, build(m, 1, 2, m.slots[9]))),
    );
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    await move(owner, {
      day: date,
      kind: "batch",
      qty: 5,
      dish: 1,
      ready: "12:00",
      external: crypto.randomUUID(),
      reason: "",
    });
    await assert.rejects(
      hold(customers[7], build(await menu(), 2)),
      /Too early/,
    );
    await hold(customers[7], build(await menu(), 2, 1, m.slots[55]));
    await assert.rejects(workspace(customers[0]));
    await assert.rejects(manage(customers[1], "pause", true));
    await db.tx(() => track(date));
  });
  await t.test(
    "collection checks, duplicate handoff and refunds do not restore portions",
    async () => {
      const [b] = await tickets("a.person=$1", [customers[0].id]);
      for (const action of ["Preparing", "Ready for pickup"])
        await change(owner, { id: b.id, action });
      await assert.rejects(
        change(owner, { id: b.id, action: "Collected", code: "0" }),
      );
      await change(owner, { id: b.id, action: "Collected", code: b.code });
      await assert.rejects(
        change(owner, { id: b.id, action: "Collected", code: b.code }),
      );
      const before = (await menu()).foods[0].left;
      await change(owner, {
        id: b.id,
        action: "Refund",
        confirmed: true,
        reason: "Test refund",
      });
      await tick();
      assert.equal((await menu()).foods[0].left, before);
    },
  );
  await t.test(
    "reconcile money, purchases, saves, ratings and movements",
    async () => {
      const { reports } = await import("../lib/reports");
      await db.q("insert into favorites values($1,1,now())", [customers[0].id]);
      await db.q(
        "insert into ratings select attempt,1,5 from bookings where status='Collected'",
      );
      const result = await reports({
        start: (await readMenu()).today,
        end: date,
      });
      const d = result.dishes.find((x) => x.name === "Chicken Biryani")!;
      assert.equal(+String(d.portions), 2);
      assert.equal(String(d.saves), "1");
      assert.equal(String(d.rating), "5.0");
      assert.equal(String(result.inventory[0].counter), "6");
      assert.equal(String(result.reconciliation[0].mismatches), "0");
      assert.equal(String(result.reconciliation[0].unassigned), "0");
      assert.equal(String(result.money[0].net), "44000");
      assert.equal(String(result.money[0].refunded), "198000");
    },
  );
  await t.test(
    "walk-in racing online checkout, external sale replay and hold expiry",
    async () => {
      const today = (await readMenu()).today;
      await db.q("update offerings set opening=1 where day=$1 and dish=1", [
        today,
      ]);
      const m = await readMenu();
      const counter = {
        day: today,
        dish: 1,
        kind: "walk",
        qty: 1,
        reason: "Counter",
        external: crypto.randomUUID(),
      };
      if (m.foods[0].message) {
        await move(owner, counter);
        await move(owner, counter);
        assert.equal((await readMenu()).foods[0].left, 0);
        return;
      }
      const slot = m.slots.find((s) => m.foods[0].possible[s.id])!;
      const outcomes = await Promise.allSettled([
        move(owner, counter),
        hold(customers[8], build(m, 1, 1, slot)),
      ]);
      assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, 1);
      if (outcomes[0].status === "fulfilled") await move(owner, counter);
      assert.equal((await readMenu()).foods[0].left, 0);
      const f = await readMenu();
      const expire = await hold(customers[9], build(f, 2, 4, f.slots.at(-1)!));
      const before = (await readMenu()).foods[3].left;
      await db.q(
        "update attempts set expires=now()-interval '5 seconds' where id=$1",
        [expire],
      );
      await tick();
      await tick();
      assert.equal((await readMenu()).foods[3].left, before + 2);
    },
  );
  await t.test(
    "multi-dish cancellation keeps allocated food until explicit return",
    async () => {
      const m = await menu(),
        b = build(m, 2, 2, m.slots[16]);
      b.lines.push(...build(m, 1, 4).lines);
      b.revision = review(m, b.lines, b.slot, b.pickup);
      const key = await hold(customers[10], b);
      await pay(key);
      const cancel = {
        id: key,
        action: "Cancelled",
        confirmed: true,
        reason: "Cannot fulfil",
      };
      await assert.rejects(change(customers[11], cancel));
      await change(owner, cancel);
      await tick();
      assert.equal((await menu()).foods[1].left, m.foods[1].left - 2);
      assert.equal((await menu()).foods[3].left, m.foods[3].left - 1);
      await change(owner, { ...cancel, action: "Return" });
      await assert.rejects(change(owner, { ...cancel, action: "Return" }));
      assert.equal((await menu()).foods[1].left, m.foods[1].left);
      assert.equal((await menu()).foods[3].left, m.foods[3].left);
    },
  );
  await t.test(
    "draft copied without stock, publication, pause, rejected schedule change",
    async () => {
      const { dayAt } = await import("../lib/menu");
      const c = (await menu()).settings;
      const fresh = dayAt(c, 2);
      const input = {
        day: fresh,
        foods: (await menu()).foods.map((f) => ({
          ...f,
          online_limit: f.opening,
        })),
        publish: false,
        copy: true,
      };
      await manage(owner, "daily", input);
      assert.equal((await readMenu(fresh)).foods.length, 0);
      const draft = await readMenu(fresh, true);
      assert.ok(draft.foods.every((d) => !d.opening && !d.held && !d.paid));
      await manage(owner, "daily", {
        ...input,
        copy: false,
        publish: true,
        foods: draft.foods.map((f) => ({
          ...f,
          opening: 4,
          online_limit: 4,
          paused: f.id === 1,
        })),
      });
      assert.equal((await readMenu(fresh)).foods[0].message, "Taking a break");
      await manage(owner, "pause", true);
      assert.equal((await menu()).blocked, "Bookings paused");
      await manage(owner, "pause", false);
      await assert.rejects(
        manage(owner, "settings", { ...c, closures: date }),
        /resolve affected/,
      );
    },
  );
  await t.test(
    "sessions, ownership, payment and quantity boundaries",
    async () => {
      const { permit, limit } = db;
      assert.throws(() => permit(null), /Sign in/);
      assert.deepEqual(await tickets("a.person=$1", [customers[15].id]), []);
      await limit("code-check", 1);
      await assert.rejects(limit("code-check", 1));
      const m = await menu(),
        b = build(m, 2, 3, m.slots[10]);
      b.lines.push({ ...b.lines[0] });
      b.revision = review(m, [{ ...b.lines[0], qty: 4 }], b.slot, b.pickup);
      const key = await hold(customers[12], b);
      assert.equal((await attempt(key)).total, 4 * m.foods[2].price);
      await db.q("update attempts set provider='demo_'||id where id=$1", [key]);
      await simulate(key, "fail");
      assert.equal((await menu()).foods[2].left, m.foods[2].left);
    },
  );
  await t.test(
    "publish a range with Friday exceptions, protect existing services and enforce an independent online quota",
    async () => {
      const { dayAt } = await import("../lib/menu");
      const c = (await menu()).settings;
      const start = dayAt(c, 4),
        end = dayAt(c, 11);
      const foods = (await menu()).foods.map((f) => ({
        id: f.id,
        cooking: true,
        special: false,
        paused: false,
        opening: 1000,
        online_limit: 300,
        weekdays: f.id === 1 ? [0, 1, 2, 3, 4, 6] : [0, 1, 2, 3, 4, 5, 6],
      }));
      const template = {
        day: start,
        through: end,
        foods,
        publish: true,
        copy: false,
      };
      await manage(owner, "daily", template);
      const days = (await readMenu()).days.filter(
        (d) => d >= start && d <= end,
      );
      assert.equal(days.length, 8);
      for (const d of days) {
        const f = (await readMenu(d)).foods;
        assert.equal(
          f.some((x) => x.id === 1),
          new Date(d).getUTCDay() !== 5,
        );
        assert.equal(f.find((x) => x.id === 2)?.left, 300);
      }
      await assert.rejects(
        manage(owner, "daily", template),
        /No eligible dates/,
      );
      const key = await hold(customers[13], build(await readMenu(start), 3, 2));
      assert.equal(
        (await readMenu(start)).foods.find((x) => x.id === 2)?.left,
        297,
      );
      await pay(key);
      const after = (await readMenu(start, true)).foods.find(
        (x) => x.id === 2,
      )!;
      assert.equal(after.physical, 997);
      assert.equal(after.left, 297);
      const reduced = foods.map((f) => ({ ...f, online_limit: 2 }));
      await assert.rejects(
        manage(owner, "daily", {
          ...template,
          through: undefined,
          foods: reduced,
        }),
        /committed/,
      );
      await manage(owner, "daily", {
        ...template,
        replace: true,
        foods: reduced,
      });
      assert.equal(
        (await readMenu(start)).foods.find((x) => x.id === 2)?.left,
        297,
      );
      const last = await readMenu(end);
      assert.equal(last.foods.find((x) => x.id === 2)?.left, 2);
      const results = await Promise.allSettled(
        [14, 15].map((i) => hold(customers[i], build(last, 2, 2))),
      );
      assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
      const sold = (await readMenu(end, true)).foods.find((x) => x.id === 2)!;
      assert.equal(sold.left, 0);
      assert.equal(sold.physical, 998);
      await move(owner, {
        day: end,
        dish: 2,
        kind: "batch",
        qty: 10,
        reason: "Extra batch",
        external: crypto.randomUUID(),
      });
      assert.equal(
        (await readMenu(end)).foods.find((x) => x.id === 2)?.left,
        0,
      );
    },
  );
  await t.test(
    "revising one service day leaves other dates alone and counter sales only reduce online stock below the cap",
    async () => {
      const { dayAt } = await import("../lib/menu");
      const c = (await menu()).settings;
      const today = dayAt(c);
      const m = await readMenu(today, true);
      const foods = m.foods.map((f) => ({
        id: f.id,
        opening: f.id === 6 ? 1000 : f.opening + f.batch + f.correction,
        online_limit: f.id === 6 ? 300 : f.opening + f.batch + f.correction,
        cooking: true,
        paused: false,
        special: false,
      }));
      const payload = { day: today, foods, publish: true, copy: false };
      await manage(owner, "daily", payload);
      const count = async () =>
        (await readMenu(today, true)).foods.find((f) => f.id === 6)!;
      assert.equal((await count()).left, 300);
      await move(owner, {
        day: today,
        dish: 6,
        kind: "walk",
        qty: 700,
        reason: "",
        external: crypto.randomUUID(),
      });
      assert.equal((await count()).left, 300);
      await move(owner, {
        day: today,
        dish: 6,
        kind: "walk",
        qty: 1,
        reason: "",
        external: crypto.randomUUID(),
      });
      assert.equal((await count()).left, 299);
      const limit = foods.map((f) => ({
        ...f,
        online_limit: f.id === 6 ? 100 : f.online_limit,
      }));
      await manage(owner, "daily", { ...payload, foods: limit });
      assert.equal((await count()).left, 100);
      await assert.rejects(
        manage(owner, "daily", {
          ...payload,
          foods: foods.map((f) => ({ ...f, priorLimit: 300 })),
        }),
        /limit changed/,
      );
      assert.ok((await menu()).foods.find((f) => f.id === 6)!.left < 100);
      await assert.rejects(
        manage(owner, "daily", {
          ...payload,
          foods: foods.map((f) => ({ ...f, online_limit: 1001 })),
        }),
      );
    },
  );
});
