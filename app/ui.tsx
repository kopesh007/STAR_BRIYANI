"use client";
import { shopName } from "../lib/brand";
import {
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import AccountForm from "./account-form";
import Link from "next/link";
import { X, Minus, Plus, Eye, EyeOff, ChevronLeft } from "lucide-react";
import { reference, type Food, type Ticket } from "../lib/types";
export async function api<T = unknown>(
  action: string,
  data?: unknown,
): Promise<T> {
  const staff = ["/staff", "/admin"].includes(location.pathname);
  let r: Response;
  try {
    r = await fetch("/api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Star-View": staff ? "staff" : "store",
      },
      body: JSON.stringify({ action, data }),
      cache: "no-store",
      signal: AbortSignal.timeout(
        staff ? (action === "dashboard" ? 25000 : 45000) : 15000,
      ),
    });
  } catch (error) {
    if (
      error instanceof Error &&
      ["TimeoutError", "AbortError"].includes(error.name)
    )
      throw new Error(
        "The server took too long to respond. Check for saved changes before trying again.",
      );
    throw new Error("Unable to reach the shop. Check your connection.");
  }
  const result = await r.json().catch(() => {
    throw new Error("The shop is temporarily unavailable. Please try again.");
  });
  if (!r.ok) throw new Error(result.error || "Check your connection.");
  return result;
}
export function Star({
  size = 24,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      viewBox="0 0 48 48"
      height={size}
      width={size}
      fill="currentColor"
    >
      <path d="M21.6 3Q24 -2 26.4 3C29 16 32 19 45 21.6Q50 24 45 26.4C32 29 29 32 26.4 45Q24 50 21.6 45C19 32 16 29 3 26.4Q-2 24 3 21.6C16 19 19 16 21.6 3" />
    </svg>
  );
}
export function OrderIdentity({
  ticket,
}: {
  ticket: Pick<Ticket, "pickup" | "id">;
}) {
  return (
    <span className="order-identity">
      <bdi dir="auto">{ticket.pickup}</bdi>
      <small>{reference(ticket.id)}</small>
    </span>
  );
}
export function Brand() {
  return (
    <Link className="brand" href="/" aria-label={shopName + " home"}>
      <Star size={29} />
      {shopName}
    </Link>
  );
}
export function Sheet({
  title,
  children,
  onClose,
  back,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  back?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!,
      trigger = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    el.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      el.close();
      document.body.style.overflow = previousOverflow;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="glass-window"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet">
        <div className="row heading">
          {back && (
            <button aria-label="Back" className="circle" onClick={back}>
              <ChevronLeft />
            </button>
          )}
          <h2>{title}</h2>
          <button
            onClick={onClose}
            className="circle ml-auto"
            aria-label="Close"
          >
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function Step({
  qty,
  set,
  max,
  name,
}: {
  qty: number;
  set: (n: number) => void;
  max: number;
  name: string;
}) {
  return qty ? (
    <div className="step row">
      <button
        className="circle"
        aria-label={"Remove one " + name}
        onClick={() => set(qty - 1)}
      >
        <Minus size={17} />
      </button>
      <strong>{qty}</strong>
      <button
        className="circle"
        disabled={qty >= max}
        aria-label={"Add one " + name}
        onClick={() => set(qty + 1)}
      >
        <Plus size={17} />
      </button>
    </div>
  ) : (
    <button
      className="add primary"
      aria-label={"Add " + name}
      disabled={!max}
      onClick={() => set(1)}
    >
      Add <Plus size={19} />
    </button>
  );
}
// The refracted layer is drawn once per photo or resize. The clear layer stays native.
export function FlutedPhoto({ f }: { f: Food }) {
  const image = useRef<HTMLImageElement>(null),
    canvas = useRef<HTMLCanvasElement>(null);
  const [clear, set] = useState(false);
  const [fallback, fail] = useState(false);
  useEffect(() => {
    const img = image.current!,
      el = canvas.current!,
      box = el.parentElement!;
    const reduced = matchMedia(
      "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce)",
    );
    let frame = 0,
      target = 0,
      x = 0;
    const render = () => {
      if (
        reduced.matches ||
        ("connection" in navigator &&
          (navigator.connection as { saveData?: boolean })?.saveData)
      ) {
        el.hidden = true;
        return;
      }
      if (!img.naturalWidth || !box.offsetWidth) return;
      try {
        const w = (el.width = box.clientWidth * 2),
          h = (el.height = box.clientHeight * 2);
        const source = document.createElement("canvas"),
          blur = document.createElement("canvas");
        for (const node of [source, blur]) {
          node.width = w;
          node.height = h;
        }
        const a = source.getContext("2d")!,
          b = blur.getContext("2d")!,
          out = el.getContext("2d")!;
        const width = w * 0.88,
          height = (width * img.naturalHeight) / img.naturalWidth;
        a.drawImage(
          img,
          w * 0.06,
          ((h - height) * f.crop) / 100 + h * 0.09,
          width,
          height,
        );
        b.filter = "blur(4px)";
        b.drawImage(source, 0, 0);
        for (let i = 0; i < w; i++) {
          const u = ((i % 27) / 27 - 0.5) * 2;
          const src = Math.min(
            w - 1,
            Math.max(
              0,
              i - 6.4 * u * Math.sqrt(Math.max(0, 1 - u * u)) + 2 * u * u,
            ),
          );
          out.globalAlpha = 1;
          out.drawImage(source, src, 0, 1, h, i, 0, 1, h);
          out.globalAlpha = 0.06 + 0.66 * Math.abs(u) ** 3;
          out.drawImage(blur, src, 0, 1, h, i, 0, 1, h);
          out.globalAlpha = 0.02 + 0.27 * Math.exp(-((u + 0.79) ** 2) / 0.019);
          out.fillStyle = "#fff9ec";
          out.fillRect(i, 0, 1, h);
          out.globalAlpha = 0.11 * Math.max(0, u) ** 7;
          out.fillStyle = "#68361f";
          out.fillRect(i, 0, 1, h);
        }
        el.hidden = false;
        box.classList.add("rendered");
      } catch {
        el.hidden = true;
      }
    };
    const ease = () => {
      x += (target - x) * 0.26;
      el.style.setProperty("--pointer", x + "px");
      if (Math.abs(x - target) > 0.25) frame = requestAnimationFrame(ease);
      else frame = 0;
    };
    function move(e: PointerEvent) {
      if (e.pointerType !== "mouse" || reduced.matches) return;
      target = e.clientX - box.getBoundingClientRect().left;
      if (!frame) frame = requestAnimationFrame(ease);
      box.classList.add("over");
    }
    const leave = () => box.classList.remove("over");
    const observer = new ResizeObserver(render);
    observer.observe(box);
    img.addEventListener("load", render);
    el.addEventListener("contextlost", () => {
      el.hidden = true;
    });
    reduced.addEventListener("change", render);
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerleave", leave);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      img.removeEventListener("load", render);
      reduced.removeEventListener("change", render);
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerleave", leave);
    };
  }, [f.photo, f.crop]);
  return (
    <button
      className={"photo tint" + f.id + (clear ? " clear" : "")}
      onClick={() => set(!clear)}
      aria-label={(clear ? "Restore glass on " : "Reveal photo of ") + f.name}
      aria-pressed={clear}
    >
      <img
        loading="lazy"
        alt={f.alt}
        ref={image}
        src={f.photo === "/food/1.webp" ? "/food/1-small.webp" : f.photo}
        onError={() => fail(true)}
        style={{
          top: 9 + f.crop + "%",
          transform: "translateY(-" + f.crop + "%)",
        }}
      />
      <canvas aria-hidden ref={canvas} />
      {fallback && <span>Photo unavailable</span>}
      <span className="eye">
        {clear ? <EyeOff size={18} /> : <Eye size={18} />}
      </span>
    </button>
  );
}
export function subscribe(refresh: () => void) {
  if (typeof EventSource === "undefined") return () => {};
  const events = new EventSource("/api/events");
  let timer: number | undefined;
  events.onmessage = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, 160);
  };
  return () => {
    window.clearTimeout(timer);
    events.close();
  };
}
export type Identity = {
  url: string;
  key: string;
  accounts?: boolean;
  google?: string;
};
export function SignIn({
  demo,
  auth,
  onDone,
  staff = false,
}: {
  demo: boolean;
  auth: Identity;
  onDone: () => void;
  staff?: boolean;
}) {
  if (auth.accounts)
    return <AccountForm staff={staff} google={auth.google} onDone={onDone} />;
  return <LegacySignIn demo={demo} auth={auth} onDone={onDone} staff={staff} />;
}
function LegacySignIn({
  demo,
  auth,
  onDone,
  staff,
}: {
  demo: boolean;
  auth: Identity;
  onDone: () => void;
  staff: boolean;
}) {
  const [email, setEmail] = useState(""),
    [code, setCode] = useState(""),
    [stage, setStage] = useState("email"),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [factor, setFactor] = useState(""),
    [qr, setQr] = useState("");
  const client = useRef<import("@supabase/supabase-js").SupabaseClient | null>(
    null,
  );
  async function submit() {
    setBusy(true);
    setMessage("");
    try {
      if (demo) {
        await api("auth", staff ? "owner" : "guest");
        onDone();
        return;
      }
      if (!client.current) {
        const { createClient } = await import("@supabase/supabase-js");
        client.current = createClient(auth.url, auth.key, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
      }
      const supa = client.current.auth;
      if (stage === "email") {
        const r = await supa.signInWithOtp({
          email,
          options: { shouldCreateUser: !staff },
        });
        if (r.error) throw r.error;
        setStage("code");
        return;
      }
      const result =
        stage === "code"
          ? await supa.verifyOtp({ email, token: code, type: "email" })
          : await supa.mfa.challengeAndVerify({ factorId: factor, code });
      if (result.error) throw result.error;
      const login = await api<{ mfa?: boolean }>(
        "auth",
        (await supa.getSession()).data.session?.access_token,
      );
      if (login.mfa) {
        const factors = await supa.mfa.listFactors();
        const current = factors.data?.totp[0];
        if (current) setFactor(current.id);
        else {
          const r = await supa.mfa.enroll({ factorType: "totp" });
          if (r.error) throw r.error;
          setQr(r.data.totp.qr_code);
          setFactor(r.data.id);
        }
        setStage("mfa");
        setCode("");
        return;
      }
      await supa.signOut({ scope: "local" });
      onDone();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {demo ? (
        <>
          <p>Local demo · Test payments only</p>
          <p className="muted">
            Use the shared sample {staff ? "owner" : "customer"} account. Keep
            personal information out of this demo.
          </p>
        </>
      ) : (
        <>
          <p>
            {stage === "email"
              ? "Sign in, create an account or recover access with a one-time email code."
              : stage === "code"
                ? "Enter the verification code sent to " + email + "."
                : "Enter the code from your authenticator."}
          </p>
          {qr && (
            <img src={qr} alt="Scan this QR code with your authenticator" />
          )}
          {stage === "email" ? (
            <label>
              Email address
              <input
                required
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
          ) : (
            <label>
              Verification code
              <input
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          )}
        </>
      )}
      {message && <p role="alert">{message}</p>}
      <button className="primary wide" disabled={busy}>
        {busy
          ? "Please wait…"
          : demo
            ? staff
              ? "Enter demo workspace"
              : "Continue as demo guest"
            : stage === "email"
              ? "Send code"
              : "Verify code"}
      </button>
      {!demo && stage === "code" && (
        <button
          type="button"
          onClick={() => {
            setCode("");
            setStage("email");
          }}
        >
          Use another email or resend
        </button>
      )}
    </form>
  );
}
