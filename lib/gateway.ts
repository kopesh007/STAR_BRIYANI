import { shopName } from "./brand";
import Stripe from "stripe";
import { attempt, capture, release, notify, type Attempt } from "./orders";
import {
  mode,
  demo,
  tx,
  collection,
  opts,
  find,
  put,
  now,
  remove,
  store,
  check,
  reportError,
} from "./db";
const live = mode === "live";
let provider: Stripe | undefined;
export function stripe() {
  const secret = process.env.STRIPE_SECRET_KEY;
  check(
    mode !== "hosted" &&
      !demo &&
      secret?.startsWith(live ? "sk_live_" : "sk_test_") &&
      (!live || process.env.LIVE_APPROVED === "yes"),
    "Payment gateway disabled.",
  );
  return (provider ??= new Stripe(secret!, {
    timeout: 8000,
    maxNetworkRetries: 1,
  }));
}
let merchantVerified = false;
async function merchant() {
  if (!merchantVerified) {
    const me = await stripe().accounts.retrieveCurrent();
    check(me.id === process.env.STRIPE_ACCOUNT, "Wrong payment account.");
    merchantVerified = true;
  }
}
export async function startPayment(key: string) {
  const a = await tx(() => attempt(key), false);
  if (
    !a ||
    a.state !== "held" ||
    a.provider ||
    Date.now() >= Date.parse(a.expires)
  )
    return;
  let session = "demo_" + key,
    url: string | null = null;
  if (!demo) {
    await merchant();
    const callback = process.env.APP_URL + "/?order=" + key;
    const s = await stripe().checkout.sessions.create(
      {
        mode: "payment",
        client_reference_id: key,
        metadata: { attempt: key },
        payment_intent_data: { metadata: { attempt: key } },
        allowed_payment_method_types: ["card"],
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: a.currency.toLowerCase(),
              unit_amount: a.total,
              product_data: { name: `${shopName} · Counter pickup` },
            },
          },
        ],
        success_url: callback,
        cancel_url: callback,
      },
      { idempotencyKey: "checkout-" + key },
    );
    session = s.id;
    url = s.url;
  }
  await tx(async () => {
    await collection("attempts").updateOne(
      { id: key, provider: null },
      [
        {
          $set: {
            provider: session,
            url: { $cond: [{ $eq: ["$state", "held"] }, url, null] },
          },
        },
      ],
      opts(),
    );
  });
}
export async function recordWebhook(raw: string, signature: string) {
  const e = stripe().webhooks.constructEvent(
    raw,
    signature,
    process.env.STRIPE_WEBHOOK_SECRET!,
  );
  check(
    e.livemode === live &&
      (!e.account || e.account === process.env.STRIPE_ACCOUNT),
    "Wrong payment environment.",
  );
  if (!e.type.startsWith("checkout.session.")) return;
  const s = e.data.object as Stripe.Checkout.Session;
  if (!s.metadata?.attempt) return;
  await tx(async () => {
    await put(
      "events",
      { id: e.id },
      { $setOnInsert: { id: e.id, provider: s.id, received: now() } },
      true,
    );
    await put(
      "attempts",
      { id: s.metadata!.attempt, provider: null },
      { $set: { provider: s.id } },
    );
  });
}
async function close(key: string, outcome: string) {
  await tx(async () => {
    const a = await attempt(key);
    if (a?.state === "held") await release(a, outcome);
    else if (a?.outcome === "checking")
      await put("attempts", { id: key }, { $set: { outcome, issue: null } });
  });
}
export async function simulate(key: string, action: string) {
  check(demo, "Demo unavailable.", 403);
  const a = await tx(() => attempt(key), false);
  check(
    a?.state === "held" && a.provider === "demo_" + key,
    "Check payment status.",
  );
  if (Date.now() >= Date.parse(a.expires)) return close(key, "expired");
  if (action === "fail") return close(key, "failed");
  check(action === "pay", "Unknown test action.");
  await capture({
    attempt: key,
    session: a.provider,
    reference: "test_" + key,
    amount: a.total,
    currency: a.currency,
    captured: Date.now(),
  });
}
export async function reconcile(a: Attempt, cancel = false) {
  const due = Date.now() >= Date.parse(a.expires);
  if (demo) {
    if (due || cancel) await close(a.id, due ? "expired" : "cancelled");
    return;
  }
  await merchant();
  if (!a.provider) {
    if (!due) {
      await startPayment(a.id);
      return;
    }
    // Find a timed-out creation without opening a new payment session past the deadline.
    const created = {
      gte: Math.floor(Date.parse(a.created) / 1000) - 5,
      lte: Math.ceil(Date.parse(a.expires) / 1000) + 60,
    };
    for await (const s of stripe().checkout.sessions.list({
      created,
      limit: 100,
    })) {
      if (s.client_reference_id === a.id && s.metadata?.attempt === a.id) {
        await put(
          "attempts",
          { id: a.id, provider: null },
          { $set: { provider: s.id } },
        );
        await reconcile(await attempt(a.id), true);
        return;
      }
    }
    if (Date.now() > Date.parse(a.expires) + 90000)
      await close(a.id, "expired");
    return;
  }
  const api = stripe();
  const s = await api.checkout.sessions.retrieve(a.provider, {
    expand: ["payment_intent.latest_charge"],
  });
  check(
    s.id === a.provider &&
      s.client_reference_id === a.id &&
      s.metadata?.attempt === a.id &&
      s.livemode === live &&
      s.currency === a.currency.toLowerCase() &&
      s.amount_total === a.total,
    "Mismatched checkout",
  );
  if (s.payment_status === "paid") {
    const pi = s.payment_intent as Stripe.PaymentIntent;
    const ch = pi.latest_charge as Stripe.Charge;
    check(
      pi.status === "succeeded" &&
        pi.metadata.attempt === a.id &&
        pi.amount_received === a.total &&
        pi.currency === s.currency &&
        pi.livemode === live &&
        ch.captured &&
        ch.paid &&
        ch.amount_captured === a.total &&
        ch.currency === pi.currency &&
        ch.payment_intent === pi.id,
      "Capture requires review.",
    );
    await capture({
      session: s.id,
      reference: pi.id,
      amount: pi.amount_received,
      attempt: a.id,
      currency: a.currency,
      captured: ch.created * 1000,
    });
  } else if (s.status === "expired") await close(a.id, "expired");
  else if (s.status === "open" && (due || cancel)) {
    const result = await api.checkout.sessions.expire(s.id);
    if (result.status === "expired")
      await close(a.id, due ? "expired" : "cancelled");
  }
}
async function refunds() {
  const pending = await collection("refunds")
    .aggregate([
      {
        $match: {
          status: { $in: ["requested", "processing", "retrying"] },
          next_try: { $lte: now() },
        },
      },
      { $sort: { next_try: 1 } },
      { $limit: 20 },
      {
        $lookup: {
          from: "payments",
          localField: "attempt",
          foreignField: "attempt",
          as: "p",
        },
      },
      { $unwind: "$p" },
      {
        $set: {
          payment: "$p.reference",
          amount: "$p.amount",
          currency: "$p.currency",
        },
      },
    ])
    .toArray();
  for (const r of pending) {
    try {
      let status = "succeeded",
        ref = "sim_" + r.attempt;
      if (!demo) {
        await merchant();
        const api = stripe();
        const result = r.reference
          ? await api.refunds.retrieve(r.reference)
          : await api.refunds.create(
              { payment_intent: r.payment, amount: r.amount },
              { idempotencyKey: "refund-" + r.attempt },
            );
        check(
          result.payment_intent === r.payment &&
            result.amount === r.amount &&
            result.currency === r.currency.toLowerCase(),
          "Refund mismatch.",
        );
        status = result.status || "pending";
        ref = result.id;
      }
      const done = status === "succeeded",
        next = done
          ? "refunded"
          : ["failed", "canceled"].includes(status)
            ? "failed"
            : "processing";
      await tx(async () => {
        const x = await put(
          "refunds",
          { attempt: r.attempt, status: { $ne: "refunded" } },
          {
            $set: {
              reference: ref,
              status: next,
              resolved: done ? now() : null,
              next_try: now(45000),
            },
          },
        );
        if (x.matchedCount && next !== "processing") {
          await notify(
            r.attempt,
            done ? "Refunded" : "Refund needs assistance",
          );
          if (done)
            await put("attempts", { id: r.attempt }, { $set: { issue: null } });
        }
      });
    } catch (e) {
      reportError(e, "refund");
      await put(
        "refunds",
        { attempt: r.attempt, status: { $ne: "refunded" } },
        {
          $inc: { retries: 1 },
          $set: {
            next_try: now(60000),
            status: r.retries >= 7 ? "failed" : "retrying",
          },
        },
      );
    }
  }
}
async function mail() {
  const rows = await collection("outbox")
    .aggregate([
      {
        $match: { sent: null, retries: { $lt: 10 }, next_try: { $lte: now() } },
      },
      { $sort: { next_try: 1 } },
      { $limit: 20 },
      {
        $lookup: {
          from: "attempts",
          localField: "attempt",
          foreignField: "id",
          as: "a",
        },
      },
      {
        $lookup: {
          from: "profiles",
          localField: "a.person",
          foreignField: "id",
          as: "p",
        },
      },
      { $set: { email: { $first: "$p.email" } } },
    ])
    .toArray();
  for (const row of rows) {
    try {
      const customer = row.recipient === "customer";
      if (!demo) {
        const r = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + process.env.RESEND_API_KEY,
            "Idempotency-Key": row.id,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: process.env.MAIL_FROM,
            to: customer ? row.email : process.env.STAFF_EMAIL,
            subject: `${shopName} pickup update`,
            text:
              row.message +
              "\n" +
              process.env.APP_URL +
              (customer ? "/?order=" + row.attempt : "/staff"),
          }),
          signal: AbortSignal.timeout(8000),
        });
        check(r.ok, "Email unavailable.");
      }
      await put("outbox", { id: row.id }, { $set: { sent: now() } });
    } catch (e) {
      reportError(e, "notification");
      await put(
        "outbox",
        { id: row.id, sent: null },
        {
          $inc: { retries: 1 },
          $set: { next_try: now(30000 * (row.retries + 1)) },
        },
      );
    }
  }
}
export async function tick() {
  const stale = { state: "held", expires: { $lt: now(-90000) } };
  await tx(async () => {
    for (const x of await find("attempts", stale, {}, 30)) {
      await release(await attempt(x.id), "checking");
      await put(
        "attempts",
        { id: x.id },
        { $set: { issue: "Reservation released · verify payment" } },
      );
    }
    await put("installation", { mode }, { $set: { heartbeat: now() } });
  });
  const events = await find(
    "events",
    { processed: null },
    { received: 1 },
    100,
  );
  const list = await find(
    "attempts",
    {
      $or: [
        { provider: { $in: events.map((e) => e.provider) } },
        {
          $and: [
            { $or: [{ state: "held" }, { outcome: "checking" }] },
            {
              $or: [
                { checked: null },
                { checked: { $lt: now(-12000) } },
                { state: "held", expires: { $lte: now() } },
              ],
            },
          ],
        },
      ],
    },
    { checked: 1 },
    30,
  );
  for (const x of list) {
    const a = await attempt(x.id);
    try {
      await reconcile(a);
      const matching = events.filter((e) => e.provider === a.provider);
      if (matching.length)
        await collection("events").updateMany(
          { id: { $in: matching.map((e) => e.id) } },
          { $set: { processed: now() } },
        );
      await put("attempts", { id: a.id }, { $set: { checked: now() } });
    } catch (e) {
      reportError(e, "reconcile");
      await put(
        "attempts",
        { id: a.id },
        { $set: { issue: "Payment needs review", checked: now() } },
      );
    }
  }
  await refunds();
  await mail();
  await remove("outbox", {
    sent: { $lt: now(-86400000 * (await store()).settings.retention) },
  });
}
