import { z } from "zod";
import {
  accounts,
  collection,
  find,
  many,
  now,
  opts,
  put,
  insert,
  revision,
  store,
  one,
  check,
  audit,
} from "./db";
import { item, tickets } from "./orders";
import {
  dayAt,
  draft,
  instant,
  makeSlots,
  readMenu,
  windows,
  track,
} from "./menu";
import type { Settings, Person } from "./types";
const count = z.int().min(0).max(100000);
const planned = z
  .object({
    pickupFrom: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
    pickupTo: z
      .string()
      .regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/)
      .optional(),
    priorLimit: count.nullable().optional(),
    previous: count.optional(),
    id: item,
    opening: count,
    online_limit: count,
    cooking: z.boolean(),
    special: z.boolean(),
    paused: z.boolean(),
    weekdays: z
      .array(z.int().min(0).max(6))
      .max(7)
      .default([0, 1, 2, 3, 4, 5, 6]),
  })
  .refine((f) => f.online_limit <= f.opening, {
    message: "Online parcels cannot exceed total prepared.",
  });
const input = z.object({
  planRevision: z.int().nonnegative().optional(),
  day: z.iso.date(),
  through: z.iso.date().optional(),
  replace: z.boolean().default(false),
  copy: z.boolean(),
  publish: z.boolean(),
  foods: z.array(planned).min(1),
});
// Called inside the booking service's serialized transaction.
export async function plan(p: Person, c: Settings, raw: unknown) {
  const b = input.parse(raw),
    end = b.through || b.day;
  check(
    b.day >= dayAt(c) && end >= b.day,
    "Choose a valid date range starting today or later.",
  );
  const dishes = await find("dishes");
  const ids = new Set(b.foods.map((f) => f.id));
  check(
    b.foods.length === dishes.length && dishes.every((d) => ids.has(d.id)),
    "The catalog has changed. Reload Daily menu to review the current dishes.",
  );
  if (accounts && !b.copy) {
    for (const f of b.foods) {
      f.opening = f.online_limit;
      const from = f.pickupFrom || c.open,
        to = f.pickupTo || c.close;
      const mins = (s: string) =>
        Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
      const first =
        mins(c.open) +
        Math.ceil((mins(from) - mins(c.open)) / c.interval) * c.interval;
      if (f.cooking)
        check(
          from >= c.open && to <= c.close && first + c.interval <= mins(to),
          "Choose pickup times within " +
            c.open +
            " – " +
            c.close +
            " that fit at least one " +
            c.interval +
            " minute slot for dish " +
            f.id +
            ".",
        );
    }
  }
  const closed = new Set(c.closures.split(/[ ,\n]+/));
  if (b.through) {
    check(!b.copy && b.publish, "Choose Publish for a range.");
    const days: number = (Date.parse(end) - Date.parse(b.day)) / 86400000 + 1;
    check(days <= 366, "Plan up to one year at a time.");
    const range = { $gte: b.day, $lte: end };
    const existing = await collection("service").distinct(
      "day",
      { day: range },
      opts(),
    );
    const busy = new Set(
      await collection("attempts").distinct("day", { day: range }, opts()),
    );
    for (const d of await collection("movements").distinct(
      "day",
      { day: range },
      opts(),
    ))
      busy.add(d);
    const dates: string[] = [],
      skipped: string[] = [];
    const records = [],
      states: import("mongodb").Document[] = [];
    const { paused } = await store();
    for (let i = 0; i < days; i++) {
      const day = new Date(Date.parse(b.day) + i * 86400000)
        .toISOString()
        .slice(0, 10);
      if (
        closed.has(day) ||
        busy.has(day) ||
        (existing.includes(day) && !b.replace)
      ) {
        skipped.push(day);
        continue;
      }
      const slots = windows(day, c);
      check(slots.length, "Check store hours and pickup interval.");
      dates.push(day);
      const offerings = b.foods.map((f) => {
        const cooking =
          f.cooking && f.weekdays.includes(new Date(day).getUTCDay());
        const state =
          !cooking || !dishes.find((x) => x.id === f.id)?.active
            ? "unpublished"
            : f.paused || paused
              ? "paused"
              : f.online_limit
                ? "available"
                : "depleted";
        states.push({
          day,
          dish: f.id,
          state,
          at: now(),
          revision: revision(),
        });
        return {
          dish: f.id,
          pickupFrom: f.pickupFrom,
          pickupTo: f.pickupTo,
          cooking,
          opening: cooking ? f.opening : 0,
          online_limit: cooking ? f.online_limit : 0,
          paused: f.paused,
          special: f.special,
        };
      });
      records.push({
        replaceOne: {
          filter: { day },
          replacement: {
            day,
            published: true,
            offerings,
            slots,
            planRevision: revision(),
          },
          upsert: true,
        },
      });
    }
    check(
      dates.length,
      "No eligible dates. Existing plans are skipped unless you select replacement. Dates with orders, holds, movements or closures are protected.",
    );
    await collection("service").bulkWrite(records, opts());
    await many("availability", states);
    await audit(p, "range", { ...b, dates, skipped });
    return {
      message:
        "Published " +
        dates.length +
        " service dates." +
        (skipped.length
          ? " Skipped " + skipped.length + " protected or existing dates."
          : ""),
      skipped,
    };
  }
  const existing = await one("service", { day: b.day });
  if (accounts)
    check(
      b.planRevision === (existing?.planRevision ?? 0),
      "This daily menu has changed. Reopen Daily menu to review the latest version.",
    );
  check(!existing || !b.copy, "Copy into an empty date.");
  await draft(b.day, b.copy);
  const before = await readMenu(b.day, true);
  if (accounts && !b.copy && before.foods.some((f) => f.due > 0)) {
    const active = await tickets({ day: b.day }, "staff");
    for (const t of active) {
      for (const line of t.lines) {
        const food = b.foods.find((f) => f.id === line.dish)!;
        check(
          food.cooking &&
            instant(b.day, food.pickupFrom || c.open, c) <=
              Date.parse(t.start) &&
            instant(b.day, food.pickupTo || c.close, c) >= Date.parse(t.end),
          line.name +
            " has an active booking. Keep its pickup window and use Paused to stop new bookings.",
        );
      }
    }
  }
  const offerings = [];
  if (!b.copy)
    for (const f of b.foods) {
      const old = before.foods.find((r) => r.id === f.id)!;
      const used = old.held + old.paid;
      check(
        f.online_limit >= used,
        old.name +
          " already has " +
          used +
          (accounts
            ? " parcels booked. Keep at least that online limit."
            : " parcels held or committed. Keep at least that online limit."),
      );
      check(
        f.priorLimit === undefined || f.priorLimit === old.online_limit,
        "Online limit changed. Reopen Daily menu before saving.",
      );
      if (existing?.published && !accounts) {
        check(
          f.previous === undefined ||
            f.previous === old.opening + old.correction + old.batch,
          "Stock changed. Reopen Daily menu to review the current totals.",
        );
        const delta = f.opening - (old.opening + old.correction + old.batch);
        check(
          delta >= -old.available,
          old.name +
            " has protected stock. Check Inventory before reducing the total.",
        );
        if (delta)
          await insert("movements", {
            id: crypto.randomUUID(),
            day: b.day,
            dish: f.id,
            kind: "correction",
            qty: delta,
            reason: "Daily menu · adjusted prepared total",
            actor: p.id,
            ready: now(),
            created: now(),
          });
      }
      offerings.push({
        dish: f.id,
        opening: existing?.published && !accounts ? old.opening : f.opening,
        pickupFrom: f.pickupFrom,
        pickupTo: f.pickupTo,
        cooking: f.cooking,
        paused: f.paused,
        special: f.special,
        online_limit: f.online_limit,
      });
    }
  await put(
    "service",
    { day: b.day },
    { $set: { planRevision: revision(), ...(!b.copy ? { offerings } : {}) } },
  );
  if (b.publish && !existing?.published && !b.copy) {
    check(!closed.has(b.day), "This is an exceptional closure.");
    await makeSlots(b.day, c);
    await put("service", { day: b.day }, { $set: { published: true } });
  }
  await audit(p, "daily", b);
  await track(b.day);
  return {
    planRevision: revision(),
    message: b.copy
      ? "Copied the previous menu. Set new quantities."
      : b.publish
        ? "Menu published."
        : "Draft saved.",
  };
}
