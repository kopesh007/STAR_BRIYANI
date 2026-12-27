import {
  collection,
  client,
  tx,
  mode,
  accounts,
  demo,
  put,
  many,
  one,
  store,
  check,
  reportError,
} from "../lib/db";
import { draft, dayAt, makeSlots, track } from "../lib/menu";
import { initialSettings, initialDishes, sampleStock } from "../lib/seed";
export async function migrate() {
  await indexes();
  const settings = initialSettings(demo);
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
      await many(
        "categories",
        ["Biryani", "Fried Rice", "Noodles"].map((name, i) => ({
          id: i + 1,
          name,
        })),
      );
      await many("dishes", initialDishes(demo || accounts));
    }
    if (!demo && !accounts) return;
    if (demo && !(await one("profiles", { role: "owner" })))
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
        opening: sampleStock[o.dish - 1],
      }));
      await put("service", { day }, { $set: { published: true, offerings } });
      await makeSlots(day, c);
      await track(day);
    }
  });
}
export const keys: Record<string, string[]> = {
  credentials: ["person", "?google"],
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
