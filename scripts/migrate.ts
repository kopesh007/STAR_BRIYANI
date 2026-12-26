import {
  collection,
  client,
  tx,
  mode,
  demo,
  put,
  many,
  one,
  store,
  check,
  reportError,
} from "../lib/db";
import { draft, dayAt, makeSlots, track } from "../lib/menu";
import type { Settings } from "../lib/types";
export async function migrate() {
  await indexes();
  const settings: Settings = {
    address: demo ? "Star Biryani, Demo Street, Chennai" : "",
    map: demo ? "https://maps.google.com/?q=Chennai" : "",
    contact: demo ? "counter@example.test" : "",
    instructions: demo ? "Show your pickup code at the counter." : "",
    zone: "Asia/Kolkata",
    currency: "INR",
    locale: "en-IN",
    open: "00:00",
    close: "24:00",
    closures: "",
    interval: 15,
    lead: 20,
    hold: 5,
    cutoff: 0,
    max: 10,
    orders: 8,
    portions: 24,
    low: 5,
    tax: 0,
    inclusive: true,
    charge: 0,
    cancel: demo
      ? "Cancel before preparation and at least 30 minutes before pickup for a full refund."
      : "",
    missed: demo ? "Missed pickups are not automatically refunded." : "",
    cancelBefore: 30,
    enabled: demo,
    retention: 30,
  };
  await put(
    "installation",
    { singleton: true, mode },
    { $setOnInsert: { singleton: true, mode, revision: 0, schema: 1 } },
    true,
  );
  await tx(async () => {
    await put(
      "stores",
      { id: 1 },
      { $setOnInsert: { id: 1, settings, paused: false } },
      true,
    );
    if (!(await one("dishes"))) {
      const names = [
        "Chicken Biryani",
        "Chicken Fried Rice",
        "Egg Fried Rice",
        "Veg Fried Rice",
        "Chicken Noodles",
        "Seashell Noodles",
      ];
      await many(
        "categories",
        ["Biryani", "Fried Rice", "Noodles"].map((name, i) => ({
          id: i + 1,
          name,
        })),
      );
      await many(
        "dishes",
        names.map((name, i) => ({
          id: i + 1,
          name,
          category: [1, 2, 2, 2, 3, 3][i],
          sort: i + 1,
          active: true,
          price: demo ? [22000, 18000, 15000, 13000, 18000, 16000][i] : 0,
          prep: 20,
          photo: "/food/" + (i + 1) + ".webp",
          alt: name,
          crop: 50,
          description: "",
          ingredients: "",
          dietary: "",
          allergens: "",
        })),
      );
    }
    if (!demo) return;
    if (!(await one("profiles", { role: "owner" })))
      await many(
        "profiles",
        ["owner", "guest"].map((x) => ({
          id: crypto.randomUUID(),
          email: x + "@example.test",
          name: "Demo " + x,
          role: x === "owner" ? "owner" : "customer",
          cart: {},
        })),
      );
    const c = (await store()).settings;
    for (let i = 0; i < 2; i++) {
      const day = dayAt(c, i);
      if (await one("service", { day })) continue;
      await draft(day);
      const service = await one("service", { day });
      const offerings = service!.offerings.map((o: { dish: number }) => ({
        ...o,
        opening: [24, 16, 12, 9, 14, 5][o.dish - 1],
      }));
      await put("service", { day }, { $set: { published: true, offerings } });
      await makeSlots(day, c);
      await track(day);
    }
  });
}
export const keys: Record<string, string[]> = {
  installation: ["singleton"],
  stores: ["id"],
  profiles: ["id", "email"],
  sessions: ["token", "-person"],
  limits: ["-key at"],
  categories: ["id"],
  dishes: ["id"],
  service: ["day"],
  movements: ["id", "?external", "-day dish"],
  attempts: [
    "id",
    "person idem",
    "?provider",
    "-day state",
    "-state expires",
    "-person created",
    "-outcome checked",
  ],
  payments: ["attempt", "reference", "-captured"],
  events: ["id", "-processed received", "-provider"],
  refunds: ["attempt", "?reference", "-status next_try"],
  bookings: ["attempt", "-status created"],
  history: ["-attempt"],
  favorites: ["person dish"],
  ratings: ["attempt dish"],
  outbox: ["id", "attempt message recipient", "-sent next_try"],
  audit: ["-created"],
  availability: ["-day dish revision"],
  rejected: ["-day dish"],
  uploads: ["id"],
};
export async function indexes() {
  for (const [name, indexes] of Object.entries(keys)) {
    const specs: import("mongodb").IndexDescription[] = indexes.map((x) => {
      const fields = x.replace(/^[-?]/, "").split(" ");
      return {
        key: Object.fromEntries(fields.map((f) => [f, 1])),
        unique: !x.startsWith("-"),
        ...(x.startsWith("?")
          ? { partialFilterExpression: { [fields[0]]: { $type: "string" } } }
          : {}),
      };
    });
    if (name === "attempts")
      specs.push({
        key: { person: 1 },
        unique: true,
        partialFilterExpression: { state: "held" },
      });
    if (["sessions", "limits"].includes(name))
      specs.push({ key: { purge: 1 }, expireAfterSeconds: 0 });
    await collection(name).createIndexes(specs);
  }
}
if (process.argv[1]?.endsWith("migrate.ts"))
  migrate()
    .finally(() => client().close())
    .catch((e) => {
      reportError(e, "migration");
      process.exitCode = 1;
    });
