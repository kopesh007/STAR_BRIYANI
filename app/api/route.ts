import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  tx,
  q,
  one,
  permit,
  limit,
  leads,
  check,
  demo,
  mode,
  digest,
  Problem,
  reportError,
  audit,
} from "../../lib/db";
import { demoAccess } from "../../lib/demo-preview";
import { readMenu } from "../../lib/menu";
import {
  attempt,
  change,
  day,
  hold,
  id,
  item,
  tickets,
} from "../../lib/orders";
import { reconcile, simulate, startPayment } from "../../lib/gateway";
import { manage, move, workspace } from "../../lib/staff";
import { reports } from "../../lib/reports";
import type { Person } from "../../lib/types";
const headers = { "Cache-Control": "private, no-store" };
const reply = (data: unknown) =>
  NextResponse.json(data ?? { ok: true }, { headers });
async function signIn(input: unknown, session: string) {
  const token = z.string().max(8192).parse(input);
  let email: string,
    uid: string = crypto.randomUUID(),
    mfa = false;
  if (demo) {
    check(["guest", "owner"].includes(token), "Choose a demo account.");
    email = token + "@example.test";
    mfa = true;
  } else {
    const { auth } = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data } = await auth.getUser(token);
    check(
      data.user?.email && data.user.email_confirmed_at,
      "Verify your email to sign in.",
      401,
    );
    uid = data.user.id;
    email = data.user.email;
    const claims = await auth.getClaims(token);
    mfa = claims.data?.claims.aal === "aal2";
  }
  const key = randomBytes(32).toString("hex");
  const result = await tx(async () => {
    if (!demo)
      await q(
        "insert into profiles(id,email) values($1,$2) on conflict(id) do update set email=$2",
        [uid, email],
      );
    const user = await one<Person>("select * from profiles where email=$1", [
      email,
    ]);
    check(user && (demo || user.id === uid), "Sign in failed.", 401);
    if (user.role !== "customer" && !mfa) return { mfa: true };
    await q("insert into sessions values($1,$2,$3,now()+interval '12 hours')", [
      digest(key),
      user.id,
      mfa,
    ]);
    return { user };
  });
  const r = reply(result);
  if (result.user)
    r.cookies.set(session, key, {
      httpOnly: true,
      secure: !demo,
      sameSite: "lax",
      path: "/",
      maxAge: 43200,
    });
  return r;
}
export async function POST(req: NextRequest) {
  try {
    const origin = req.headers.get("origin");
    const access = demo ? demoAccess(req.headers.get("host"), origin) : null;
    check(
      (demo ? access !== "deny" : !!origin && origin === process.env.APP_URL) &&
        req.headers.get("content-type")?.startsWith("application/json"),
      "Invalid request origin.",
      403,
    );
    check(
      Number(req.headers.get("content-length")) <= 4500000,
      "Request too large.",
      413,
    );
    const { action, data } = z
      .object({ action: z.string(), data: z.unknown().optional() })
      .parse(await req.json());
    check(
      access !== "menu" || action === "menu",
      "This preview is for browsing the menu only.",
      403,
    );
    const session =
      req.headers.get("x-star-view") === "staff"
        ? "star_staff"
        : "star_session";
    const cookie = digest(req.cookies.get(session)?.value || "");
    if (action === "menu")
      return reply(await tx(() => readMenu(day.optional().parse(data)), false));
    if (action === "auth") {
      await limit("signin:" + req.headers.get("x-real-ip"), 25);
      return signIn(data, session).catch((e) => {
        if (e instanceof Problem)
          return NextResponse.json({ error: e.message }, { status: e.status });
        reportError(e, "identity");
        return NextResponse.json(
          { error: "Could not sign in." },
          { status: 400 },
        );
      });
    }
    const p = await tx(
      () =>
        one<Person>(
          "select p.* from sessions s join profiles p on p.id=s.person where s.token=$1 and s.expires>now() and (s.mfa or p.role='customer')",
          [cookie],
        ),
      false,
    );
    if (action === "me")
      return reply({
        user: p || null,
        orders: p ? await tickets("a.person=$1", [p.id]) : [],
        favorites: p
          ? (
              await q<{ dish: number }>(
                "select dish from favorites where person=$1",
                [p.id],
              )
            ).map((f) => f.dish)
          : [],
      });
    permit(p);
    if (action === "logout") {
      await q("delete from sessions where token=$1", [cookie]);
      const r = reply({ ok: true });
      r.cookies.delete(session);
      return r;
    }
    if (action === "cart") {
      const cart = z
        .record(
          z.string().regex(/^[1-6]$/),
          z.object({
            qty: z.int().positive().max(1000),
            price: z.int().nonnegative(),
            name: z.string().max(80),
          }),
        )
        .parse(data);
      await q("update profiles set cart=$1 where id=$2", [cart, p.id]);
    } else if (action === "name") {
      await q("update profiles set name=$1 where id=$2", [
        z.string().trim().min(1).max(70).parse(data),
        p.id,
      ]);
    } else if (action === "save") {
      const b = z.object({ id: item, saved: z.boolean() }).parse(data);
      await q(
        b.saved
          ? "insert into favorites(person,dish) values($1,$2) on conflict do nothing"
          : "delete from favorites where person=$1 and dish=$2",
        [p.id, b.id],
      );
    } else if (action === "rating") {
      const b = z
        .object({ id, dish: item, stars: z.int().min(1).max(5) })
        .parse(data);
      check(
        await one(
          `insert into ratings select a.id,l.dish,$4 from attempts a join bookings b on b.attempt=a.id join lines l using(attempt) where a.person=$1 and a.id=$2 and l.dish=$3 and b.status='Collected' on conflict(attempt,dish) do update set stars=excluded.stars returning stars`,
          [p.id, b.id, b.dish, b.stars],
        ),
        "Only collected dishes can be rated.",
      );
    } else if (action === "hold") {
      permit(p, "customer");
      await limit("pay:" + p.id, 8);
      const key = await hold(p, data);
      try {
        await startPayment(key);
      } catch (e) {
        reportError(e, "checkout-create");
      }
      return reply({ id: key });
    } else if (action === "resolve") {
      await limit("verify:" + p.id, 18);
      const b = z
        .object({ id, method: z.enum(["pay", "fail", "cancel", "check"]) })
        .parse(data);
      const a = await attempt(b.id);
      check(a?.person === p.id, "Order unavailable.", 404);
      if (b.method === "pay" || b.method === "fail")
        await simulate(a.id, b.method);
      else if (a.state === "held" || a.outcome === "checking")
        await reconcile(a, b.method === "cancel");
    } else if (action === "change") {
      await limit("handoff:" + p.id, 20);
      if ((data as { action: string }).action === "Collected")
        await limit("pickup:" + p.id, 6);
      await change(p, data);
    } else if (action === "workspace")
      return reply(await workspace(p, day.optional().parse(data)));
    else if (action === "move") await move(p, data);
    else if (action === "reports") {
      permit(p, ...leads);
      return reply(await tx(() => reports(data), false));
    } else if (action === "export") {
      permit(p, "owner");
      await audit(p, "export", z.object({ start: day, end: day }).parse(data));
      return reply(await tx(() => reports(data), false));
    } else if (action === "upload") {
      permit(p, ...leads);
      await limit("upload:" + p.id, 10);
      const dataUrl = z
        .string()
        .regex(/^data:image\/(jpeg|png|webp);base64,/)
        .max(4400000)
        .parse(data);
      const sharp = (await import("sharp")).default;
      const image = sharp(Buffer.from(dataUrl.split(",")[1], "base64"), {
        limitInputPixels: 16000000,
      });
      check(
        ["jpeg", "png", "webp"].includes((await image.metadata()).format || ""),
        "Use a JPEG, PNG or WebP file.",
      );
      const bytes = await image
        .rotate()
        .resize({ width: 1400, withoutEnlargement: true })
        .webp({ quality: 88 })
        .toBuffer();
      return reply({
        path:
          "/api/photo/" +
          (
            await one("insert into uploads(data) values($1) returning id", [
              bytes,
            ])
          ).id,
      });
    } else return reply(await manage(p, action, data));
    return reply({ ok: true });
  } catch (e) {
    if (e instanceof z.ZodError)
      return NextResponse.json(
        {
          error:
            "Check " +
            (e.issues[0].path.join(" ") || "the form") +
            ". " +
            e.issues[0].message,
        },
        { status: 400, headers },
      );
    if (e instanceof Problem)
      return NextResponse.json(
        { error: e.message },
        { status: e.status, headers },
      );
    reportError(e, "api-" + mode);
    return NextResponse.json(
      { error: "Unable to verify changes. Refresh and check your orders." },
      { status: 503, headers },
    );
  }
}
