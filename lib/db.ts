import { Pool, types, type PoolClient } from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { Settings, Person } from "./types";
types.setTypeParser(1082, (x) => x);
types.setTypeParser(1184, (x) => new Date(x).toISOString());
const globalDb = globalThis as typeof globalThis & { starPool?: Pool };
export const pool = (globalDb.starPool ??= new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 8,
  connectionTimeoutMillis: 4000,
  allowExitOnIdle: true,
}));
const context = new AsyncLocalStorage<PoolClient>();
export const mode = process.env.STAR_MODE || "disabled";
export const demo =
  mode === "demo" &&
  process.env.NODE_ENV !== "production" &&
  process.env.STAR_LOCAL === "loopback";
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
export async function q<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return (await (context.getStore() || pool).query(sql, params)).rows as T[];
}
export async function one<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) {
  return (await q<T>(sql, params))[0];
}
export async function tx<T>(fn: () => Promise<T>, write = true) {
  check(
    process.env.DATABASE_URL && (demo || ["staging", "live"].includes(mode)),
    "Ordering is not configured",
    503,
  );
  const c = await pool.connect();
  try {
    await c.query(
      write ? "begin" : "begin isolation level repeatable read read only",
    );
    if (write) await c.query("select pg_advisory_xact_lock(680410)");
    check(
      (await c.query("select mode from installation")).rows[0]?.mode === mode,
      "Database environment mismatch",
      503,
    );
    const result = await context.run(c, fn);
    await c.query("commit");
    return result;
  } catch (err) {
    await c.query("rollback");
    if (err instanceof Problem && err.shortage)
      await c.query(
        "insert into rejected(day,dish,qty) values($1,$2,$3)",
        err.shortage,
      );
    throw err;
  } finally {
    c.release();
  }
}
export const store = () =>
  one<{ settings: Settings; paused: boolean }>("select * from stores");
export async function audit(p: Person, action: string, data: unknown) {
  await q("insert into audit(actor,action,detail) values($1,$2,$3)", [
    p.id,
    action,
    JSON.stringify(data),
  ]);
}
export async function limit(key: string, max: number) {
  await tx(async () => {
    const r = await one(
      "select count(*)::int n from limits where key=$1 and at>now()-interval '1 minute'",
      [digest(key)],
    );
    check(
      Number(r.n) < max,
      "Too many tries. Wait a minute and try again.",
      429,
    );
    await q("insert into limits(key) values($1)", [digest(key)]);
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
