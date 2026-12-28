import { z } from "zod";
import { randomInt } from "node:crypto";
import {
  check,
  invalidate,
  mode,
  accounts,
  tx,
  one,
  insert,
  put,
  now,
  collection,
  opts,
  Problem,
  permit,
  leads,
  audit,
  staff,
} from "./db";
import { readMenu, track } from "./menu";
import {
  review,
  slotProblem,
  totals,
  active,
  reference,
  type Line,
  type Person,
  type Ticket,
} from "./types";
export const id = z.uuid();
export const day = z.iso.date();
export const item = z.int().min(1).max(6);
export const reason = z.string().trim().min(3).max(300);
const order = z.object({
  day,
  slot: id,
  idem: id,
  revision: z.string().max(12000),
  pickup: z.string().trim().min(1).max(70),
  lines: z
    .array(
      z.object({
        dish: item,
        qty: z.int().positive().max(200),
        price: z.int().positive(),
        name: z.string().max(80),
      }),
    )
    .min(1)
    .max(30),
});
export async function hold(person: Person, input: unknown) {
  check(mode !== "hosted", "Online payment is disabled.", 403);
  return reserve(person, input, false);
}
export async function book(person: Person, input: unknown) {
  check(accounts, "Direct booking unavailable.", 403);
  permit(person, "customer");
  return reserve(person, input, true);
}
async function reserve(person: Person, input: unknown, direct: boolean) {
  const b = order.parse(input);
  return tx(async () => {
    const prior = await one("attempts", { person: person.id, idem: b.idem });
    const hash = JSON.stringify(b);
    if (prior) {
      check(prior.revision === hash, "This request changed. Check My orders.");
      return prior.id;
    }
    check(
      !(await one("attempts", {
        person: person.id,
        $or: [{ state: "held" }, { outcome: "checking" }],
      })),
      "A payment is already in progress. Check My orders.",
    );
    const m = await readMenu(b.day),
      c = m.settings;
    check(!m.blocked, m.blocked);
    const lines: Line[] = [];
    for (const l of b.lines) {
      const d = m.foods.find((d) => d.id === l.dish);
      check(
        d && d.price === l.price && d.name === l.name,
        "Menu changed. Review current prices in your cart.",
      );
      const match = lines.find((x) => x.dish === d.id);
      if (match) match.qty += l.qty;
      else lines.push({ ...l });
    }
    for (const l of lines) {
      const f = m.foods.find((d) => d.id === l.dish)!;
      if (l.qty > f.left)
        throw new Problem(
          f.left
            ? "Only " +
                f.left +
                " " +
                f.name +
                " left. Change the quantity in your cart."
            : f.name + " sold out today.",
          409,
          [m.day, f.id, l.qty],
        );
    }
    const slot = m.slots.find((s) => s.id === b.slot);
    check(slot, "Pickup time expired. Select another time.");
    const conflict = slotProblem(m, slot, lines);
    check(!conflict, conflict + ". Choose another pickup time.");
    check(
      b.revision === review(m, lines, b.slot, b.pickup),
      "The menu or pickup terms changed. Review your order again.",
    );
    const prices = totals(
      lines.reduce((s, l) => s + l.qty * l.price, 0),
      c,
    );
    check(prices.total <= 99999999, "This order exceeds the payment limit.");
    const {
      address,
      map,
      instructions,
      contact,
      cancel,
      missed,
      cancelBefore,
      zone,
      locale,
      inclusive,
    } = c;
    const lead = Math.max(
      c.lead,
      ...lines.map((l) => m.foods.find((d) => d.id === l.dish)!.prep),
    );
    const snap = {
      address,
      map,
      instructions,
      contact,
      cancel,
      missed,
      cancelBefore,
      zone,
      locale,
      inclusive,
      lead,
      ...prices,
    };
    const a = {
      id: crypto.randomUUID(),
      person: person.id,
      idem: b.idem,
      revision: hash,
      day: b.day,
      slot: b.slot,
      start: slot.start,
      end: slot.end,
      lines,
      snapshot: snap,
      total: prices.total,
      currency: c.currency,
      pickup: b.pickup,
      expires: now(c.hold * 60000),
      created: now(),
      state: direct ? "committed" : "held",
      outcome: direct ? "unpaid" : "pending",
    };
    await insert("attempts", a);
    if (direct) await confirmBooking(a);
    await track(b.day);
    return a.id;
  });
}
export type Attempt = Ticket & { provider: string; person: string };
export async function attempt(key: string) {
  const a = await one<Attempt>("attempts", { id: key });
  check(a, "Order unavailable.", 404);
  return a;
}
export async function tickets(
  filter: { id?: string; person?: string; day?: string },
  view: "owner" | "staff" | "lead" = "owner",
) {
  const pipeline: import("mongodb").Document[] = [{ $match: filter }];
  if (view === "lead")
    pipeline.push({
      $match: {
        $or: [
          { state: "held" },
          { outcome: { $in: ["checking", "paid", "unpaid"] } },
        ],
      },
    });
  pipeline.push({
    $sort: view === "owner" ? { created: -1 } : { start: 1, created: 1 },
  });
  const kitchenView = accounts && view !== "owner";
  for (const from of kitchenView
    ? ["bookings"]
    : ["bookings", "refunds", "payments", "ratings"])
    pipeline.push({
      $lookup: { from, localField: "id", foreignField: "attempt", as: from },
    });
  if (view === "staff")
    pipeline.push({
      $match: {
        "bookings.status": {
          $in: ["Confirmed", "Preparing", "Ready for pickup"],
        },
      },
    });
  if (view === "owner")
    pipeline.push({
      $lookup: {
        from: "profiles",
        localField: "person",
        foreignField: "id",
        as: "users",
      },
    });
  const rows = await collection("attempts")
    .aggregate(pipeline, opts())
    .toArray();
  return rows.map((a) => {
    const b = a.bookings[0],
      r = a.refunds?.[0];
    const {
      id,
      day,
      start,
      end,
      expires,
      state,
      outcome,
      pickup,
      created,
      currency,
    } = a;
    return {
      id,
      day,
      start,
      end,
      expires,
      state,
      outcome,
      pickup,
      created,
      currency,
      status: b?.status,
      note: b?.note,
      refund: r?.status,
      reason: r?.reason,
      captured: a.payments?.[0]?.captured,
      ...(view === "owner"
        ? {
            code: ["Confirmed", "Preparing", "Ready for pickup"].includes(
              b?.status,
            )
              ? b.code
              : undefined,
            url: a.url,
            email: a.users[0]?.email,
          }
        : {}),
      ...(view === "lead" ? { customer: a.person, issue: a.issue } : {}),
      snapshot: kitchenView || view === "staff" ? {} : a.snapshot,
      total: view === "staff" ? 0 : a.total,
      lines: a.lines.map((l: Line) => ({
        ...l,
        price: view === "staff" ? 0 : l.price,
      })),
      ratings: Object.fromEntries(
        (a.ratings ?? []).map((r: { dish: number; stars: number }) => [
          r.dish,
          r.stars,
        ]),
      ),
    } as Ticket;
  });
}
export async function notify(
  key: string,
  status: string,
  actor?: string,
  note?: string,
) {
  await invalidate();
  await insert("history", {
    attempt: key,
    actor,
    status,
    reason: note,
    at: now(),
  });
  if (accounts) return;
  for (const recipient of ["customer", "staff"]) {
    const filter = { attempt: key, message: status, recipient };
    await put(
      "outbox",
      filter,
      {
        $setOnInsert: {
          ...filter,
          id: crypto.randomUUID(),
          retries: 0,
          next_try: now(),
        },
      },
      true,
    );
  }
}
export async function release(a: Attempt, result: string) {
  await put(
    "attempts",
    { id: a.id, state: "held" },
    { $set: { state: "released", outcome: result, url: null } },
  );
  await track(a.day);
}
export async function requestRefund(key: string, why: string) {
  await put(
    "refunds",
    { attempt: key },
    {
      $setOnInsert: {
        attempt: key,
        reason: why,
        status: "requested",
        created: now(),
        next_try: now(),
        retries: 0,
      },
    },
    true,
  );
  await notify(key, "Refund requested");
}
export type Capture = {
  attempt: string;
  session: string;
  reference: string;
  amount: number;
  currency: string;
  captured: number;
};
export async function capture(p: Capture) {
  check(!accounts, "Payments are disabled.", 403);
  return tx(async () => {
    const a = await attempt(p.attempt);
    check(
      a &&
        a.provider === p.session &&
        p.currency === a.currency &&
        a.total === p.amount &&
        p.reference,
      "Payment details do not match.",
    );
    if (await one("payments", { attempt: a.id })) return;
    await insert("payments", {
      attempt: a.id,
      reference: p.reference,
      amount: p.amount,
      currency: p.currency,
      captured: new Date(p.captured).toISOString(),
    });
    const valid =
      a.state === "held" &&
      p.captured <= Date.parse(a.expires) &&
      Date.now() + a.snapshot.lead * 60000 <= Date.parse(a.start);
    await put(
      "attempts",
      { id: a.id },
      {
        $set: {
          outcome: "paid",
          state: valid ? "committed" : "released",
          issue: valid ? null : "Late payment · refund required",
          url: null,
        },
      },
    );
    if (!valid) {
      await requestRefund(
        a.id,
        "Payment arrived after this reservation could be fulfilled.",
      );
      await track(a.day);
      return;
    }
    await confirmBooking(a);
    await track(a.day);
  });
}
async function confirmBooking(a: {
  id: string;
  person: string;
  pickup: string;
}) {
  await insert("bookings", {
    attempt: a.id,
    code: String(randomInt(100000, 1000000)),
    status: "Confirmed",
    created: now(),
  });
  await notify(a.id, "Confirmed");
  await put(
    "profiles",
    { id: a.person },
    { $set: { cart: {}, name: a.pickup } },
  );
}
export async function change(p: Person, raw: unknown) {
  const b = z
    .object({
      id,
      action: z.enum([
        "Preparing",
        "Ready for pickup",
        "Collected",
        "Missed",
        "Cancelled",
        "Delay",
        "Refund",
        "Return",
      ]),
      code: z.string().optional(),
      reason: z.string().optional(),
      confirmed: z.boolean().optional(),
      lost: z.boolean().optional(),
    })
    .parse(raw);
  return tx(async () => {
    const a = await attempt(b.id);
    const t = (await tickets({ id: b.id }))[0];
    check(a && t.status, "Booking unavailable.", 404);
    const customer = p.id === a.person && p.role === "customer";
    if (!customer) permit(p, ...staff);
    const next = b.action;
    if (customer)
      check(
        next === "Cancelled" &&
          t.status === "Confirmed" &&
          a.snapshot.cancelBefore >= 0 &&
          Date.now() < Date.parse(t.start) - a.snapshot.cancelBefore * 60000,
        "Contact the counter for help with this order.",
      );
    if (["Preparing", "Ready for pickup"].includes(next)) {
      permit(p, ...leads, "kitchen");
      check(
        t.status === (next === "Preparing" ? "Confirmed" : "Preparing"),
        "Order has already changed.",
      );
    } else if (next === "Collected" && !b.lost) {
      permit(p, ...leads, "counter");
      check(
        t.status === "Ready for pickup",
        "Only ready orders can be collected once.",
      );
      check(t.code === b.code, "Incorrect pickup code.");
    } else {
      if (!customer) permit(p, ...leads);
      check(b.confirmed, "Confirmation is required.");
      const why = reason.parse(b.reason);
      await audit(p, next, { id: a.id, why });
      if (next === "Collected")
        check(t.status === "Ready for pickup", "This pickup is not ready.");
      else if (next === "Return") {
        check(
          t.status === "Cancelled" && a.state === "committed",
          "Only cancelled, unused food can be returned once.",
        );
        await put("attempts", { id: a.id }, { $set: { state: "returned" } });
        await track(a.day);
        return;
      } else if (next === "Refund") {
        check(
          a.outcome === "paid" && !active(t) && !t.refund,
          "Cancel active orders before refunding.",
        );
        await requestRefund(a.id, why);
        return;
      } else {
        check(active(t), "This order is closed.");
        if (next === "Missed")
          check(
            Date.now() > Date.parse(t.end),
            "The pickup window has not ended.",
          );
        if (next === "Delay") {
          await put("bookings", { attempt: a.id }, { $set: { note: why } });
          await notify(a.id, "Delayed · " + why, p.id);
          return;
        }
        if (next === "Cancelled") {
          if (a.outcome === "paid") await requestRefund(a.id, why);
          else if (a.outcome === "unpaid" && t.status === "Confirmed") {
            await put(
              "attempts",
              { id: a.id },
              { $set: { state: "returned" } },
            );
            await track(a.day);
          }
        }
      }
    }
    await put(
      "bookings",
      { attempt: a.id },
      {
        $set: {
          status: next,
          note: null,
          ...(next === "Ready for pickup" ? { ready: now() } : {}),
        },
      },
    );
    await notify(a.id, next, p.id, b.reason);
    return reference(a.id);
  });
}
