import { check, client, mode, reportError, tx } from "./db";
import { hosting } from "./hosting";
import { dayAt, schedule, readMenu } from "./menu";
import { initialDishes, initialSettings, sampleStock } from "./seed";
import type { Menu } from "./types";

function sampleMenu(date?: string): Menu {
  const settings = initialSettings(true);
  settings.enabled = false;
  const now = Date.now(),
    today = dayAt(settings),
    days = [today, dayAt(settings, 1)];
  const day = date && days.includes(date) ? date : today;
  const slots = schedule(day, settings)
    .filter(
      (s) =>
        Date.parse(s.start) >= now + 60000 * (settings.lead + settings.hold),
    )
    .map((s) => ({
      ...s,
      id: s.start,
      orders: settings.orders,
      portions: settings.portions,
    }));
  const foods = initialDishes(true).map((d, i) => ({
    ...d,
    opening: 0,
    online_limit: null,
    physical: 0,
    special: false,
    paused: false,
    cooking: true,
    batch: 0,
    walk: 0,
    waste: 0,
    correction: 0,
    held: 0,
    paid: 0,
    left: sampleStock[i],
    available: 0,
    waiting: 0,
    due: 0,
    message: slots.length ? "" : "No pickup times left",
    next: slots[0]?.start || "",
    possible: Object.fromEntries(
      slots.map((s) => [s.id, Math.min(sampleStock[i], settings.max)]),
    ),
  }));
  return {
    mode: "sample",
    settings,
    today,
    days,
    day,
    now,
    slots,
    foods,
    open: false,
    paused: false,
    published: true,
    blocked: "",
  };
}

// Isolate preview records from restaurant orders, profiles and real inventory.
// A unique day key makes concurrent first requests safe across serverless instances.
async function previewMenu(date?: string) {
  const sample = sampleMenu(date);
  const db = client().db(hosting.database);
  if (
    mode === "demo" &&
    (await db.collection("installation").findOne({ mode: "demo" }))
  ) {
    const menu = await tx(() => readMenu(sample.day), false);
    if (menu.published)
      return {
        ...menu,
        mode: "preview",
        settings: { ...menu.settings, enabled: false },
      };
  }
  const catalog = db.collection<{
    _id: string;
    dishes: ReturnType<typeof initialDishes>;
  }>("menu_preview");
  const row =
    (await catalog.findOne({ _id: "catalog" })) ??
    (await catalog.findOneAndUpdate(
      { _id: "catalog" },
      { $setOnInsert: { dishes: initialDishes(true) } },
      { upsert: true, returnDocument: "after" },
    ));
  check(row, "Preview unavailable", 503);
  sample.foods = sample.foods
    .map((f) => ({ ...f, ...row.dishes.find((d) => d.id === f.id) }))
    .filter((f) => f.active);
  return sample;
}

export async function publicMenu(date?: string, strict = false): Promise<Menu> {
  if (!hosting.preview) return tx(() => readMenu(date), false);
  try {
    return await previewMenu(date);
  } catch (e) {
    if (strict) throw e;
    reportError(e, "preview-storage");
    return sampleMenu(date);
  }
}
