import { z } from "zod";
import { q, one, check, audit } from "./db";
import { dayAt, draft, makeSlots, readMenu, schedule, track } from "./menu";
import type { Settings, Person } from "./types";
const count = z.int().min(0).max(100000);
const planned = z
  .object({
    priorLimit: count.nullable().optional(),
    previous: count.optional(),
    id: z.int().min(1).max(6),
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
  day: z.iso.date(),
  through: z.iso.date().optional(),
  replace: z.boolean().default(false),
  copy: z.boolean(),
  publish: z.boolean(),
  foods: z.array(planned).length(6),
});
// Called inside the booking service's serialized transaction.
export async function plan(p: Person, c: Settings, raw: unknown) {
  const b = input.parse(raw),
    end = b.through || b.day;
  check(
    b.day >= dayAt(c) &&
      end >= b.day &&
      new Set(b.foods.map((f) => f.id)).size === 6,
    "Choose a valid date range starting today or later.",
  );
  const closed = new Set(c.closures.split(/[ ,\n]+/));
  if (b.through) {
    check(!b.copy && b.publish, "Choose Publish for a range.");
    const days: number = (Date.parse(end) - Date.parse(b.day)) / 86400000 + 1;
    check(days <= 366, "Plan up to one year at a time.");
    const existing = await q<{ day: string; busy: boolean }>(
      `select s.day,exists(select 1 from attempts a where a.day=s.day) or exists(select 1 from movements m where m.day=s.day) busy from service s where s.day between $1 and $2`,
      [b.day, end],
    );
    const byDate = new Map(existing.map((d) => [d.day, d]));
    const dates: string[] = [],
      skipped: string[] = [],
      windows: { day: string; start: string; end: string }[] = [];
    for (let i = 0; i < days; i++) {
      const day = new Date(Date.parse(b.day) + i * 86400000)
        .toISOString()
        .slice(0, 10);
      const record = byDate.get(day);
      if (closed.has(day) || (record && (!b.replace || record.busy))) {
        skipped.push(day);
        continue;
      }
      const slots = schedule(day, c);
      check(slots.length, "Check store hours and pickup interval.");
      dates.push(day);
      for (const s of slots) windows.push({ day, ...s });
    }
    check(
      dates.length,
      "No eligible dates. Existing plans are skipped unless you select replacement. Dates with orders, holds, movements or closures are protected.",
    );
    await q(
      "insert into service(day,published) select unnest($1::date[]),true on conflict(day) do update set published=true",
      [dates],
    );
    await q(
      `insert into offerings(day,dish,opening,online_limit,cooking,paused,special)
 select d.day,f.id,case when active then f.opening else 0 end,case when active then f.online_limit else 0 end,active,f.paused,f.special
 from unnest($1::date[]) d(day) cross join jsonb_to_recordset($2) f(id int,opening int,online_limit int,cooking boolean,paused boolean,special boolean,weekdays int[])
 cross join lateral (select f.cooking and extract(dow from d.day)::int=any(f.weekdays) active) choice
 on conflict(day,dish) do update set opening=excluded.opening, online_limit=excluded.online_limit,cooking=excluded.cooking,paused=excluded.paused,special=excluded.special`,
      [dates, JSON.stringify(b.foods)],
    );
    await q("delete from slots where day=any($1::date[])", [dates]);
    await q(
      `insert into slots(day,start_at,end_at,orders,portions) select day,start,finish,$2,$3 from jsonb_to_recordset($1) as w(day date,start timestamptz,finish timestamptz)`,
      [
        JSON.stringify(windows.map((w) => ({ ...w, finish: w.end }))),
        c.orders,
        c.portions,
      ],
    );
    await q(
      `insert into availability(day,dish,state) select o.day,o.dish,case when not o.cooking or not d.active then 'unpublished' when o.paused or s.paused then 'paused' when o.online_limit=0 then 'depleted' else 'available' end from offerings o join dishes d on o.dish=d.id cross join stores s where day=any($1::date[])`,
      [dates],
    );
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
  const existing = await one("select published from service where day=$1", [
    b.day,
  ]);
  check(!existing || !b.copy, "Copy into an empty date.");
  await draft(b.day, b.copy);
  const before = await readMenu(b.day, true);
  if (!b.copy)
    for (const f of b.foods) {
      const old = before.foods.find((r) => r.id === f.id)!;
      const used = old.held + old.paid;
      check(
        f.online_limit >= used,
        old.name +
          " already has " +
          used +
          " parcels held or committed. Keep at least that online limit.",
      );
      check(
        f.priorLimit === undefined || f.priorLimit === old.online_limit,
        "Online limit changed. Reopen Daily menu before saving.",
      );
      if (existing?.published) {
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
          await q(
            "insert into movements(day,dish,kind,qty,reason,actor) values($1,$2,'correction',$3,'Daily menu · adjusted prepared total',$4)",
            [b.day, f.id, delta, p.id],
          );
      }
      await q(
        "update offerings set opening=$3,cooking=$4,paused=$5,special=$6,online_limit=$7 where day=$1 and dish=$2",
        [
          b.day,
          f.id,
          existing?.published ? old.opening : f.opening,
          f.cooking,
          f.paused,
          f.special,
          f.online_limit,
        ],
      );
    }
  if (b.publish && !existing?.published && !b.copy) {
    check(!closed.has(b.day), "This is an exceptional closure.");
    await makeSlots(b.day, c);
    await q("update service set published=true where day=$1", [b.day]);
  }
  await audit(p, "daily", b);
  await track(b.day);
  return {
    message: b.copy
      ? "Copied the previous menu. Set new quantities."
      : b.publish
        ? "Menu published."
        : "Draft saved.",
  };
}
