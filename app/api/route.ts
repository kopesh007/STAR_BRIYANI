import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  tx,
  revision,
  insert,
  put,
  find,
  remove,
  now,
  one,
  permit,
  limit,
  leads,
  check,
  accounts,
  demo,
  mode,
  digest,
  Problem,
  reportError,
  audit,
} from "../../lib/db";
import { demoAccess } from "../../lib/demo-preview";
import { publicMenu } from "../../lib/public-menu";
import { hosting, previewOrigin } from "../../lib/hosting";
import {
  attempt,
  change,
  day,
  hold,
  book,
  id,
  item,
  tickets,
} from "../../lib/orders";
import { reconcile, simulate, startPayment } from "../../lib/gateway";
import { manage, move, workspace } from "../../lib/staff";
import { reports, sales } from "../../lib/reports";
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
      await put(
        "profiles",
        { id: uid },
        {
          $set: { email },
          $setOnInsert: { id: uid, name: "", role: "customer", cart: {} },
        },
        true,
      );
    const user = await one<Person>("profiles", { email });
    check(user && (demo || user.id === uid), "Sign in failed.", 401);
    if (user.role !== "customer" && !mfa) return { mfa: true };
    await insert("sessions", {
      token: digest(key),
      person: user.id,
      mfa,
      expires: now(43200000),
      purge: new Date(Date.now() + 43200000),
    });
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
    const access = accounts
      ? previewOrigin(req.headers.get("host"), origin)
        ? "hosted"
        : "deny"
      : hosting.preview
        ? previewOrigin(req.headers.get("host"), origin)
          ? "menu"
          : "deny"
        : demo
          ? demoAccess(req.headers.get("host"), origin)
          : null;
    check(
      (access !== null
        ? access !== "deny"
        : !!origin && origin === process.env.APP_URL) &&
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
      return reply(await publicMenu(day.optional().parse(data)));
    if (accounts) {
      check(
        !["hold", "resolve"].includes(action),
        "Online payments are disabled.",
        403,
      );
      if (action === "auth") {
        await limit("account:" + req.headers.get("x-real-ip"), 18);
        const identity = z
          .object({ email: z.string().max(254).optional() })
          .safeParse(data);
        if (identity.success && identity.data.email)
          await limit(
            "identity:" + identity.data.email.trim().toLowerCase(),
            10,
          );
        const { authenticate } = await import("../../lib/accounts");
        return await authenticate(data, session, cookie);
      }
    }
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
    let version = 0;
    const p = await tx(async () => {
      version = revision();
      const s = await one("sessions", {
        token: cookie,
        ...(accounts ? { portal: session } : {}),
        expires: { $gt: now() },
      });
      if (!s) return null;
      return one<Person>("profiles", {
        id: s.person,
        ...(accounts ? { role: s.role } : s.mfa ? {} : { role: "customer" }),
      });
    }, false);
    if (accounts && action === "dashboard") {
      if (!p || p.role === "customer") return reply({ user: null });
      const { date, stamp } = z
        .object({ date: day.optional(), stamp: z.string().max(180).optional() })
        .parse(data);
      // Recheck the staff session on every poll. Refresh time-dependent labels at least once per minute.
      const current = [
        p.id,
        p.role,
        date,
        version,
        Math.floor(Date.now() / 60000),
      ].join("/");
      if (current === stamp) return reply({ unchanged: true });
      const desk = await workspace(p, date);
      desk.menu.slots = [];
      for (const food of desk.menu.foods) food.possible = {};
      return reply({ user: { id: p.id, role: p.role }, desk, stamp: current });
    }
    if (action === "me")
      return reply({
        user: p,
        orders: p ? await tickets({ person: p.id }) : [],
        favorites: p
          ? (await find("favorites", { person: p.id })).map((f) => f.dish)
          : [],
      });
    permit(p);
    if (action === "logout") {
      await remove("sessions", { token: cookie });
      const r = reply({ ok: true });
      r.cookies.delete(session);
      return r;
    }
    if (action === "cart") {
      const cart = z
        .record(
          z
            .string()
            .regex(/^[1-9]\d*$/)
            .refine((value) => Number.isSafeInteger(Number(value))),
          z.object({
            qty: z.int().positive().max(1000),
            price: z.int().nonnegative(),
            name: z.string().max(80),
          }),
        )
        .parse(data);
      const keys = Object.keys(cart).map(Number);
      if (keys.length)
        check(
          (await find("dishes", { id: { $in: keys } })).length === keys.length,
          "Review unavailable dishes in your cart.",
        );
      await put("profiles", { id: p.id }, { $set: { cart } });
    } else if (action === "name") {
      await put(
        "profiles",
        { id: p.id },
        { $set: { name: z.string().trim().min(1).max(70).parse(data) } },
      );
    } else if (action === "save") {
      const b = z.object({ id: item, saved: z.boolean() }).parse(data);
      const filter = { person: p.id, dish: b.id };
      if (b.saved) {
        check(await one("dishes", { id: b.id }), "Dish not found.", 404);
        await put(
          "favorites",
          filter,
          { $setOnInsert: { ...filter, created: now() } },
          true,
        );
      } else await remove("favorites", filter);
    } else if (action === "rating") {
      const b = z
        .object({ id, dish: item, stars: z.int().min(1).max(5) })
        .parse(data);
      await tx(async () => {
        check(
          (await one("attempts", {
            id: b.id,
            person: p.id,
            "lines.dish": b.dish,
          })) &&
            (await one("bookings", { attempt: b.id, status: "Collected" })),
          "Only collected dishes can be rated.",
        );
        await put(
          "ratings",
          { attempt: b.id, dish: b.dish },
          { $set: { stars: b.stars } },
          true,
        );
      });
    } else if (action === "book") {
      permit(p, "customer");
      await limit("book:" + p.id, 8);
      return reply({ id: await book(p, data) });
    } else if (action === "move" && accounts)
      throw new Problem("Use Daily menu to set online portions.", 403);
    else if (action === "hold") {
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
    else if (accounts && action === "sales") {
      permit(p, ...leads);
      return reply(await tx(() => sales(data), false));
    } else if (action === "reports") {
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
      const key = crypto.randomUUID();
      await insert("uploads", { id: key, data: bytes });
      return reply({ path: "/api/photo/" + key });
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
