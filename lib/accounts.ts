import { randomBytes, createHmac } from "node:crypto";
import { compare, hash } from "bcryptjs";
import {
  CompactEncrypt,
  compactDecrypt,
  createRemoteJWKSet,
  jwtVerify,
} from "jose";
import { TOTP } from "otpauth";
import { z } from "zod";
import { NextResponse } from "next/server";
import {
  accounts,
  tx,
  check,
  digest,
  one,
  put,
  insert,
  remove,
  audit,
  now,
  Problem,
} from "./db";
import type { Person } from "./types";

const keys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);
const common = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(12, "Use at least 12 characters.").max(128),
  otp: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
});
const input = z.discriminatedUnion("method", [
  common.extend({ method: z.literal("login") }),
  common.extend({
    method: z.literal("register"),
    name: z.string().trim().min(1).max(70),
  }),
  common.extend({
    method: z.literal("setup"),
    invite: z.string().trim().min(24).max(100),
    secret: z
      .string()
      .regex(/^[A-Z2-7]{32}$/)
      .optional(),
  }),
  common.extend({
    method: z.literal("reset"),
    recovery: z.string().trim().min(24).max(100),
  }),
  z.object({ method: z.literal("google"), token: z.string().min(1).max(8192) }),
]);
function authKey() {
  const key = Buffer.from(process.env.STAR_AUTH_KEY?.trim() || "", "base64url");
  check(accounts && key.length === 32, "Sign-in is unavailable.", 503);
  return key;
}
function passwordInput(value: string) {
  return createHmac("sha256", authKey())
    .update("password:" + value)
    .digest("base64url");
}
const failed = "Check your credentials and sign-in page.";
const invalid = "Invalid or expired recovery code.";
let dummy: Promise<string> | undefined;
type Credential = {
  person: string;
  password?: string;
  factor?: string;
  lastStep?: number;
  google?: string;
  recovery?: string;
};
async function googleIdentity(token: string) {
  const audience = process.env.GOOGLE_CLIENT_ID?.trim();
  check(audience, "Google sign-in is unavailable.", 403);
  try {
    const { payload: p } = await jwtVerify(token, keys, {
      audience,
      issuer: ["accounts.google.com", "https://accounts.google.com"],
      algorithms: ["RS256"],
      requiredClaims: ["exp", "iat", "sub"],
    });
    check(p.email_verified === true && typeof p.sub === "string", failed);
    return {
      email: z.email().parse(p.email).toLowerCase(),
      sub: p.sub,
      name: typeof p.name === "string" ? p.name.slice(0, 70) : "",
    };
  } catch {
    throw new Problem("Could not verify your Google account.", 401);
  }
}
function verifyOTP(secret: string, token?: string, last = -1) {
  const timestamp = Date.now();
  const delta = token
    ? new TOTP({ secret }).validate({ token, window: 1, timestamp })
    : null;
  check(delta !== null, "Enter the current six-digit authenticator code.", 401);
  const step = Math.floor(timestamp / 30000) + delta;
  check(step > last, "Wait for a new authenticator code.", 401);
  return step;
}
async function seal(secret: string) {
  return new CompactEncrypt(new TextEncoder().encode(secret))
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .encrypt(authKey());
}
export async function authenticate(
  data: unknown,
  session: string,
  oldToken: string,
) {
  check(accounts, "Sign-in unavailable.", 403);
  const b = input.parse(data);
  const staff = session === "star_staff";
  check(
    staff ? b.method !== "register" : b.method !== "setup",
    "Access denied.",
    403,
  );
  const google =
    b.method === "google" ? await googleIdentity(b.token) : undefined;
  const email = b.method === "google" ? google!.email : b.email;
  const previous = await one<Person>("profiles", { email });
  const existing = previous
    ? await one<Credential>("credentials", { person: previous.id })
    : null;
  const creating =
    b.method === "setup" || b.method === "register" || (!previous && !!google);
  const recovery =
    (creating && !google) || b.method === "reset"
      ? randomBytes(24).toString("base64url")
      : undefined;
  const id = previous?.id || crypto.randomUUID();
  const profile: Person = previous || {
    email,
    id,
    name: b.method === "register" ? b.name : google?.name || "",
    role: b.method === "setup" ? "owner" : "customer",
    cart: {},
  };
  const credential: Credential = { person: id };
  if (b.method === "setup")
    check(
      await one("installation", {
        mode: "hosted",
        invite: digest(b.invite),
        inviteExpires: { $gt: now() },
      }),
      "That setup code is invalid or expired.",
      403,
    );
  if (b.method === "register" || b.method === "setup") {
    check(
      !previous,
      "This email cannot be registered. Use another email or sign in.",
    );
    if (b.method === "setup" && b.secret) {
      credential.lastStep = verifyOTP(b.secret, b.otp);
      credential.factor = await seal(b.secret);
    }
  } else if (b.method === "google") {
    check(
      !previous || existing?.google === google!.sub,
      "Use your original sign-in method.",
      401,
    );
    credential.google = google!.sub;
  } else {
    if (b.method === "login") {
      const ok = await compare(
        passwordInput(b.password),
        existing?.password || (await (dummy ??= hash("unused", 12))),
      );
      check(ok && existing?.password && previous, failed, 401);
    } else
      check(
        existing?.recovery === digest(b.recovery) && previous,
        invalid,
        401,
      );
    if (existing?.factor) {
      if (!b.otp)
        return NextResponse.json(
          { otp: true },
          { headers: { "Cache-Control": "no-store" } },
        );
      const { plaintext } = await compactDecrypt(existing.factor, authKey(), {
        keyManagementAlgorithms: ["dir"],
        contentEncryptionAlgorithms: ["A256GCM"],
      });
      credential.lastStep = verifyOTP(
        new TextDecoder().decode(plaintext),
        b.otp,
        existing.lastStep,
      );
    }
  }
  check(staff === (profile.role !== "customer"), failed, 401);
  if (recovery && b.method !== "google") {
    credential.password = await hash(passwordInput(b.password), 12);
    credential.recovery = digest(recovery);
  }
  const key = randomBytes(32).toString("hex");
  const seconds = staff ? 14400 : 43200;
  await tx(async () => {
    if (creating) {
      if (b.method === "setup") {
        check(
          !(await one("profiles", { role: "owner" })),
          "Owner already registered.",
          403,
        );
        const claimed = await put(
          "installation",
          {
            mode: "hosted",
            invite: digest(b.invite),
            inviteExpires: { $gt: now() },
          },
          { $unset: { invite: "", inviteExpires: "" } },
        );
        check(claimed.modifiedCount === 1, "Setup code has expired.", 403);
      }
      check(!(await one("profiles", { email })), "Account already registered.");
      await insert("profiles", { ...profile });
      await insert("credentials", credential);
      if (staff) await audit(profile, "bootstrap-owner", { id });
    } else {
      const current = await one<Credential>("credentials", { person: id });
      check(
        current &&
          current.password === existing?.password &&
          current.google === existing?.google &&
          current.recovery === existing?.recovery &&
          current.lastStep === existing?.lastStep &&
          (await one("profiles", { id, role: profile.role })),
        failed,
        401,
      );
      if (b.method === "reset") {
        await remove("sessions", { person: id });
        await audit(profile, "password-reset", { id });
      }
      await put("credentials", { person: id }, { $set: credential });
    }
    await remove("sessions", { token: oldToken, portal: session });
    await insert("sessions", {
      token: digest(key),
      person: id,
      portal: session,
      role: profile.role,
      expires: now(seconds * 1000),
      purge: new Date(Date.now() + seconds * 1000),
    });
  });
  const response = NextResponse.json(
    { ok: true, recovery },
    { headers: { "Cache-Control": "no-store" } },
  );
  response.cookies.set(session, key, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: seconds,
  });
  return response;
}
