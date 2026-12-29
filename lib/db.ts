import { hosting } from "./hosting";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import {
  MongoClient,
  type ClientSession,
  type Document,
  type Filter,
  type Sort,
  type UpdateFilter,
} from "mongodb";
import type { Settings, Person } from "./types";
export const mode = hosting.mode;
export const accounts =
  mode === "hosted" &&
  !hosting.preview &&
  hosting.database === "star_biryani_hosted" &&
  !!process.env.STAR_AUTH_KEY?.trim();
export const demo =
  !hosting.preview &&
  mode === "demo" &&
  process.env.NODE_ENV !== "production" &&
  process.env.STAR_LOCAL === "loopback";
const context = new AsyncLocalStorage<{
  session: ClientSession;
  heartbeat?: string;
  revision: number;
}>();
const cache = globalThis as typeof globalThis & { starMongo?: MongoClient };
export function client() {
  const uri = process.env.MONGODB_URI?.trim();
  check(
    uri &&
      (hosting.preview
        ? /^star_biryani(?:_[a-z0-9_-]+)?$/i.test(hosting.database)
        : (accounts || demo || ["staging", "live"].includes(mode)) &&
          hosting.database === "star_biryani_" + mode),
    "Ordering is not configured",
    503,
  );
  return (cache.starMongo ??= new MongoClient(uri, {
    appName: "SmartBiryani",
    maxPoolSize: 15,
    serverSelectionTimeoutMS: 7000,
    waitQueueTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    promoteBuffers: true,
    ignoreUndefined: true,
  }));
}
export function collection(name: string) {
  return client().db(hosting.database).collection(name);
}
export const opts = () => ({ session: context.getStore()?.session });
export const now = (ms = 0) => new Date(Date.now() + ms).toISOString();
type Where = Filter<Document>;
export const find = async <T extends Document = Document>(
  name: string,
  filter: Where = {},
  sort: Sort = {},
  limit = 0,
) =>
  collection(name)
    .find(filter, { ...opts(), sort, limit })
    .project<T>({ _id: 0 })
    .toArray();
export const one = async <T extends Document = Document>(
  name: string,
  filter: Where = {},
  sort: Sort = {},
) =>
  collection(name).findOne<T>(filter, {
    ...opts(),
    projection: { _id: 0 },
    sort,
  });
export const insert = (name: string, data: Document) =>
  collection(name).insertOne(data, opts());
export const put = (
  name: string,
  filter: Where,
  change: UpdateFilter<Document>,
  upsert = false,
) => collection(name).updateOne(filter, change, { ...opts(), upsert });
export const remove = (name: string, filter: Where) =>
  collection(name).deleteMany(filter, opts());
export const many = (name: string, rows: Document[]) =>
  rows.length ? collection(name).insertMany(rows, opts()) : undefined;
export const digest = (s: string) =>
  createHash("sha256").update(s).digest("hex");
export class Problem extends Error {
  constructor(
    msg: string,
    public status = 409,
    public shortage?: [string, number, number],
  ) {
    super(msg);
  }
}
export function check(test: unknown, msg: string, status = 409): asserts test {
  if (!test) throw new Problem(msg, status);
}
export function healthy(heartbeat = context.getStore()?.heartbeat) {
  return !!heartbeat && heartbeat > now(-60000);
}
// Writers touch the same document before reading inventory. A concurrent writer
// gets a write conflict and the driver re-runs the whole operation on a new snapshot.
export async function tx<T>(fn: () => Promise<T>, write = true): Promise<T> {
  check(
    !hosting.preview || (!write && mode === "demo"),
    "Menu preview only.",
    403,
  );
  try {
    return await client().withSession((session) =>
      session.withTransaction(
        async () => {
          const installation = collection("installation");
          const row = write
            ? await installation.findOneAndUpdate(
                { mode },
                { $inc: { revision: 1 } },
                { session, returnDocument: "after" },
              )
            : await installation.findOne({ mode }, { session });
          check(row, "Database environment mismatch", 503);
          return context.run(
            { session, heartbeat: row.heartbeat, revision: row.revision },
            fn,
          );
        },
        {
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
          readPreference: "primary",
          timeoutMS: 35000,
        },
      ),
    );
  } catch (err) {
    if (err instanceof Problem && err.shortage) {
      const [day, dish, qty] = err.shortage;
      await insert("rejected", { day, dish, qty, at: now() });
    }
    throw err;
  }
}
export const revision = () => context.getStore()?.revision || 0;
export async function store() {
  const row = await one<{ settings: Settings; paused: boolean }>("stores", {
    id: 1,
  });
  check(row, "Store configuration missing", 503);
  return row;
}
export async function invalidate() {
  await put("installation", { mode }, { $inc: { menuVersion: 1 } });
}
export async function audit(p: Person, action: string, detail: unknown) {
  await insert("audit", { actor: p.id, action, detail, created: now() });
}
export async function limit(key: string, max: number) {
  const hash = digest(key);
  await tx(async () => {
    check(
      (await collection("limits").countDocuments(
        { key: hash, at: { $gt: now(-60000) } },
        opts(),
      )) < max,
      "Too many tries. Wait a minute and try again.",
      429,
    );
    await insert("limits", {
      key: hash,
      at: now(),
      purge: new Date(Date.now() + 600000),
    });
  });
}
export function permit(
  p: Person | null,
  ...roles: string[]
): asserts p is Person {
  check(p, "Sign in to continue.", 401);
  check(!roles.length || roles.includes(p.role), "Access denied.", 403);
}
export const leads = ["owner", "manager"];
export const staff = [...leads, "kitchen", "counter"];
export function reportError(error: unknown, context: string) {
  console.error(
    JSON.stringify({
      context,
      id: crypto.randomUUID(),
      type: error instanceof Error ? error.name : "failure",
      code:
        error && typeof error === "object" && "code" in error
          ? error.code
          : undefined,
      time: new Date().toISOString(),
    }),
  );
}
