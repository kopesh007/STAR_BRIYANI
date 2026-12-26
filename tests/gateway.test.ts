import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import type { Person } from "../lib/types";
import { review } from "../lib/types";
test("Stripe SDK signature and payment checks with local fixtures", async (t) => {
  createRequire(process.cwd() + "/package.json")("./scripts/local.cjs")();
  const schema = "gateway_" + Date.now();
  const setup = new Pool({ connectionString: process.env.DATABASE_URL });
  await setup.query("create schema " + schema);
  const secret = randomUUID();
  Object.assign(process.env, {
    STAR_MODE: "staging",
    DATABASE_URL:
      process.env.DATABASE_URL + "?options=-csearch_path%3D" + schema,
    STRIPE_SECRET_KEY: "sk_test_" + randomUUID(),
    STRIPE_ACCOUNT: "acct_fixture",
    STRIPE_WEBHOOK_SECRET: secret,
    SUPABASE_KEY: "fixture",
    SUPABASE_URL: "https://example.invalid",
    MAIL_FROM: "fixture@example.invalid",
    RESEND_API_KEY: "fixture",
    STAFF_EMAIL: "staff@example.invalid",
  });
  const db = await import("../lib/db");
  t.after(async () => {
    await db.pool.end();
    await setup.query("drop schema " + schema + " cascade");
    await setup.end();
  });
  const { migrate } = await import("../scripts/migrate");
  const { draft, dayAt, makeSlots, readMenu } = await import("../lib/menu");
  const { hold, attempt } = await import("../lib/orders");
  const { reconcile, recordWebhook, stripe, simulate } =
    await import("../lib/gateway");
  await migrate();
  const owner = await db.one<Person>(
    "insert into profiles(id,email) values(gen_random_uuid(),'test@example.invalid') returning *",
  );
  const c = (await db.store()).settings;
  const day = dayAt(c, 1);
  const config = {
    ...c,
    enabled: true,
    map: "https://example.invalid",
    address: "Test",
    contact: "Test",
    instructions: "Test",
    cancel: "Test",
    missed: "Test",
  };
  await db.q("update stores set settings=$1", [config]);
  await db.q("delete from limits");
  await db.q("update dishes set price=12500");
  await draft(day);
  await makeSlots(day, c);
  await db.q("update service set published=true");
  await db.q("update offerings set opening=2");
  const m = await readMenu(day);
  const slot = m.slots[4].id;
  const lines = [{ dish: 1, price: 12500, name: "Chicken Biryani", qty: 1 }];
  const key = await hold(owner, {
    day,
    slot,
    idem: randomUUID(),
    revision: review(m, lines, slot, "Tester"),
    lines,
    pickup: "Tester",
  });
  const api = stripe();
  const session = {
    id: "cs_test_fixture",
    metadata: { attempt: key },
    client_reference_id: key,
    livemode: false,
    currency: "inr",
    amount_total: 12500,
    payment_status: "unpaid",
    status: "open",
    payment_intent: {
      id: "pi_fixture",
      status: "succeeded",
      metadata: { attempt: key },
      amount_received: 12500,
      currency: "inr",
      livemode: false,
      latest_charge: {
        captured: false,
        paid: true,
        amount_captured: 12500,
        created: Math.floor(Date.now() / 1000),
        payment_intent: "pi_fixture",
        currency: "inr",
      },
    },
  };
  t.mock.method(api.accounts, "retrieveCurrent", async () => ({
    id: process.env.STRIPE_ACCOUNT,
  }));
  t.mock.method(api.checkout.sessions, "retrieve", async () => session);
  const payload = JSON.stringify({
    id: "evt_fixture",
    livemode: false,
    type: "checkout.session.completed",
    data: { object: session },
  });
  const signature = api.webhooks.generateTestHeaderString({ payload, secret });
  await t.test("reject tampering and simulator outside demo", async () => {
    await assert.rejects(recordWebhook(payload + " ", signature));
    await assert.rejects(simulate(key, "pay"));
    assert.equal((await db.q("select * from events")).length, 0);
  });
  await t.test(
    "duplicate signed completion without payment creates no ticket",
    async () => {
      await recordWebhook(payload, signature);
      await recordWebhook(payload, signature);
      assert.equal((await db.q("select * from events")).length, 1);
      await reconcile(await attempt(key));
      assert.equal((await db.q("select * from bookings")).length, 0);
    },
  );
  await t.test("wrong amount and uncaptured charge rejected", async () => {
    session.payment_status = "paid";
    session.amount_total = 99;
    await assert.rejects(reconcile(await attempt(key)), /Mismatched/);
    session.amount_total = 12500;
    await assert.rejects(
      reconcile(await attempt(key)),
      /Capture requires review/,
    );
    assert.equal((await db.q("select * from payments")).length, 0);
  });
  await t.test(
    "repeated verified capture after browser close creates a single ticket",
    async () => {
      session.payment_intent.latest_charge.captured = true;
      await Promise.all([
        reconcile(await attempt(key)),
        reconcile(await attempt(key)),
      ]);
      assert.equal((await db.q("select * from payments")).length, 1);
      assert.equal((await db.q("select * from bookings")).length, 1);
      assert.equal((await db.q("select * from outbox")).length, 2);
      assert.equal((await readMenu(day)).foods[0].left, 1);
    },
  );
});
