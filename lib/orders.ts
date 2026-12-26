import { z } from "zod";
import { randomInt } from "node:crypto";
import { check, tx, one, q, Problem, permit, leads, audit, staff } from "./db";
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
  const b = order.parse(input);
  return tx(async () => {
    const prior = await one<{ id: string; revision: string }>(
      "select id,revision from attempts where person=$1 and idem=$2",
      [person.id, b.idem],
    );
    const hash = JSON.stringify(b);
    if (prior) {
      check(
        prior.revision === hash,
        "This payment request changed. Check My orders.",
      );
      return prior.id;
    }
    check(
      !(await one(
        "select id from attempts where person=$1 and (state='held' or outcome='checking')",
        [person.id],
      )),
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
    const a = await one<{ id: string }>(
      `insert into attempts(person,idem,revision,day,slot,snapshot,total,currency,pickup,expires)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()+make_interval(mins=>$10)) returning id`,
      [
        person.id,
        b.idem,
        hash,
        b.day,
        b.slot,
        snap,
        prices.total,
        c.currency,
        b.pickup,
        c.hold,
      ],
    );
    for (const l of lines)
      await q("insert into lines values($1,$2,$3,$4,$5,$6)", [
        a.id,
        b.day,
        l.dish,
        l.qty,
        l.price,
        l.name,
      ]);
    await track(b.day);
    return a.id;
  });
}
export type Attempt = Ticket & { provider: string; person: string };
export const attempt = (key: string) =>
  one<Attempt>(
    "select a.*,s.start_at as start,s.end_at as end from attempts a join slots s on s.id=a.slot where a.id=$1",
    [key],
  );
export async function tickets(
  where: string,
  args: unknown[],
  view: "owner" | "staff" | "lead" = "owner",
) {
  return q<Ticket>(
    `select a.id,a.day,s.start_at start,s.end_at as end,a.expires,a.state,a.outcome,a.pickup,a.created,b.status,b.note,r.status refund,r.reason,p.captured,
 ${view === "owner" ? "case when b.status='Ready for pickup' or b.status in ('Confirmed','Preparing') then b.code end as code,a.url,u.email," : ""}
 ${view === "lead" ? "u.id customer,a.issue," : ""}
 ${view === "staff" ? "'{}'::jsonb snapshot,0 total," : "a.snapshot,a.total,"}a.currency,
 (select json_agg(json_build_object('dish',l.dish,'name',l.name,'price',${view === "staff" ? 0 : "l.price"},'qty',l.qty) order by l.dish) from lines l where l.attempt=a.id) as lines,
 (select coalesce(jsonb_object_agg(dish,stars),'{}') from ratings where attempt=a.id) as ratings
 from attempts a join profiles u on u.id=a.person join slots s on s.id=a.slot left join bookings b on b.attempt=a.id left join payments p on p.attempt=a.id left join refunds r on r.attempt=a.id where ${where} order by ${view === "owner" ? "a.created desc" : "s.start_at,a.created"}`,
    args,
  );
}
export async function notify(
  key: string,
  status: string,
  actor?: string,
  note?: string,
) {
  await q(
    "insert into history(attempt,actor,status,reason) values($1,$2,$3,$4)",
    [key, actor, status, note],
  );
  await q(
    "insert into outbox(attempt,message,recipient) values($1,$2,'customer'),($1,$2,'staff') on conflict do nothing",
    [key, status],
  );
}
export async function release(a: Attempt, result: string) {
  await q(
    "update attempts set state='released',outcome=$2,url=null where id=$1 and state='held'",
    [a.id, result],
  );
  await track(a.day);
}
export async function requestRefund(key: string, why: string) {
  await q(
    "insert into refunds(attempt,reason) values($1,$2) on conflict do nothing",
    [key, why],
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
    if (await one("select 1 from payments where attempt=$1", [a.id])) return;
    await q("insert into payments values($1,$2,$3,$4,$5)", [
      a.id,
      p.reference,
      p.amount,
      p.currency,
      new Date(p.captured),
    ]);
    const valid =
      a.state === "held" &&
      p.captured <= Date.parse(a.expires) &&
      Date.now() + a.snapshot.lead * 60000 <= Date.parse(a.start);
    await q(
      "update attempts set outcome='paid',state=$2,issue=$3,url=null where id=$1",
      [
        a.id,
        valid ? "committed" : "released",
        valid ? null : "Late payment · refund required",
      ],
    );
    if (!valid) {
      await requestRefund(
        a.id,
        "Payment arrived after this reservation could be fulfilled.",
      );
      await track(a.day);
      return;
    }
    await q("insert into bookings(attempt,code) values($1,$2)", [
      a.id,
      String(randomInt(100000, 1000000)),
    ]);
    await notify(a.id, "Confirmed");
    await q("update profiles set cart='{}',name=$2 where id=$1", [
      a.person,
      a.pickup,
    ]);
    await track(a.day);
  });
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
    const t = (await tickets("a.id=$1", [b.id]))[0];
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
        await q("update attempts set state='returned' where id=$1", [a.id]);
        await track(a.day);
        return;
      } else if (next === "Refund") {
        check(
          !active(t) && !t.refund,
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
          await q("update bookings set note=$2 where attempt=$1", [a.id, why]);
          await notify(a.id, "Delayed · " + why, p.id);
          return;
        }
        if (next === "Cancelled") await requestRefund(a.id, why);
      }
    }
    await q(
      "update bookings set status=$2,ready=case when $2='Ready for pickup' then now() else ready end,note=null where attempt=$1",
      [a.id, next],
    );
    await notify(a.id, next, p.id, b.reason);
    return reference(a.id);
  });
}
