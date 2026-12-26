import Stripe from "stripe";
import { attempt, capture, release, notify, type Attempt } from "./orders";
import { mode, demo, tx, q, one, check, reportError } from "./db";
const live = mode === "live";
let provider: Stripe | undefined;
export function stripe() {
  const secret = process.env.STRIPE_SECRET_KEY;
  check(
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
              product_data: { name: "Star Biryani · Counter pickup" },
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
    await q(
      "update attempts set provider=$2,url=case when state='held' then $3 end where id=$1 and provider is null",
      [key, session, url],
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
    await q(
      "insert into events(id,provider) values($1,$2) on conflict do nothing",
      [e.id, s.id],
    );
    await q("update attempts set provider=coalesce(provider,$2) where id=$1", [
      s.metadata!.attempt,
      s.id,
    ]);
  });
}
async function close(key: string, outcome: string) {
  await tx(async () => {
    const a = await attempt(key);
    if (a?.state === "held") await release(a, outcome);
    else if (a?.outcome === "checking")
      await q("update attempts set outcome=$2,issue=null where id=$1", [
        key,
        outcome,
      ]);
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
        await q(
          "update attempts set provider=$2 where id=$1 and provider is null",
          [a.id, s.id],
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
  const pending = await q<{
    attempt: string;
    reference: string;
    payment: string;
    amount: number;
    currency: string;
    retries: number;
  }>(
    `select r.*,p.reference payment,p.amount,p.currency from refunds r join payments p using(attempt) where status in ('requested','processing','retrying') and next_try<=now() order by next_try limit 20`,
  );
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
        const x = await one(
          "update refunds set reference=$2,status=$3,resolved=case when $4 then now() end,next_try=now()+interval '45 seconds' where attempt=$1 and status<>'refunded' returning attempt",
          [r.attempt, ref, next, done],
        );
        if (x && next !== "processing") {
          await notify(
            r.attempt,
            done ? "Refunded" : "Refund needs assistance",
          );
          if (done)
            await q("update attempts set issue=null where id=$1", [r.attempt]);
        }
      });
    } catch (e) {
      reportError(e, "refund");
      await q(
        "update refunds set retries=retries+1,next_try=now()+interval '1 minute',status=case when retries>=7 then 'failed' else 'retrying' end where attempt=$1 and status<>'refunded'",
        [r.attempt],
      );
    }
  }
}
async function mail() {
  const rows = await q<{
    id: string;
    email: string;
    recipient: string;
    message: string;
    attempt: string;
  }>(
    `select o.*,u.email from outbox o join attempts a on a.id=o.attempt join profiles u on u.id=a.person where sent is null and retries<10 and next_try<=now() limit 20`,
  );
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
            subject: "Star Biryani pickup update",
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
      await q("update outbox set sent=now() where id=$1", [row.id]);
    } catch (e) {
      reportError(e, "notification");
      await q(
        "update outbox set retries=retries+1,next_try=now()+interval '30 seconds'*(retries+1) where id=$1",
        [row.id],
      );
    }
  }
}
export async function tick() {
  await tx(async () => {
    await q("delete from limits where at<now()-interval '10 minutes'");
    await q("delete from sessions where expires<=now()");
    const stale = await q<{ id: string }>(
      "select id from attempts where state='held' and expires<now()-interval '90 seconds'",
    );
    for (const x of stale) {
      await release(await attempt(x.id), "checking");
      await q(
        "update attempts set issue='Reservation released · verify payment' where id=$1",
        [x.id],
      );
    }
  });
  const list = await q<{ id: string }>(
    `select distinct a.id from attempts a left join events e on e.provider=a.provider and processed is null where e.id is not null or ((a.state='held' or a.outcome='checking') and (a.checked is null or a.checked<now()-interval '12 seconds' or a.expires<=now() and a.state='held')) limit 30`,
  );
  for (const x of list) {
    const a = await attempt(x.id);
    try {
      const events = await q<{ id: string }>(
        "select id from events where provider=$1 and processed is null",
        [a.provider],
      );
      await reconcile(a);
      await q("update events set processed=now() where id=any($1)", [
        events.map((e) => e.id),
      ]);
      await q("update attempts set checked=now() where id=$1", [a.id]);
    } catch (e) {
      reportError(e, "reconcile");
      await q(
        "update attempts set issue='Payment needs review',checked=now() where id=$1",
        [a.id],
      );
    }
  }
  await refunds();
  await mail();
  await q(
    "delete from outbox where sent<now()-make_interval(days=>(select (settings->>'retention')::int from stores))",
  );
}
