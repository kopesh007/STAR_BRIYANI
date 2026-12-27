"use client";
import { useState, useRef, useEffect, type FormEvent } from "react";
import { Eye, EyeOff, KeyRound, Copy, ShieldCheck } from "lucide-react";
import Script from "next/script";
import { api } from "./ui";
import "./accounts.css";

type Google = {
  accounts: {
    id: {
      initialize: (args: {
        client_id: string;
        callback: (a: { credential: string }) => void;
      }) => void;
      renderButton: (el: HTMLElement, opts: object) => void;
    };
  };
};
type Method = "register" | "login" | "reset" | "setup";
const actions = {
  login: "Sign in",
  register: "Create account",
  reset: "Reset password",
  setup: "Create owner account",
};
function GoogleButton({
  clientId,
  submit,
}: {
  clientId: string;
  submit: (token: string) => void;
}) {
  const holder = useRef<HTMLDivElement>(null),
    [ready, setReady] = useState(false);
  const callback = useRef(submit);
  useEffect(() => {
    callback.current = submit;
  }, [submit]);
  useEffect(() => {
    const google = (window as Window & { google?: Google }).google;
    if (!ready || !google || !holder.current) return;
    google.accounts.id.initialize({
      client_id: clientId,
      callback: ({ credential }) => callback.current(credential),
    });
    google.accounts.id.renderButton(holder.current, {
      theme: "outline",
      shape: "pill",
      size: "large",
    });
  }, [clientId, ready]);
  return (
    <>
      <Script
        src="https://accounts.google.com/gsi/client"
        onReady={() => setReady(true)}
      />
      <div className="google-login" ref={holder} />
    </>
  );
}

export default function AccountForm({
  staff,
  google,
  onDone,
}: {
  staff: boolean;
  google?: string;
  onDone: () => void;
}) {
  const [method, setMethod] = useState<Method>("login"),
    [busy, lock] = useState(false),
    [error, warn] = useState(""),
    [visible, reveal] = useState(false),
    [otp, challenge] = useState(false),
    [secret, setSecret] = useState(""),
    [recovery, save] = useState(""),
    [copied, mark] = useState(false);
  function change(action: Method) {
    setMethod(action);
    warn("");
    reveal(false);
    challenge(false);
    setSecret("");
  }
  async function send(input: object) {
    if (busy) return;
    lock(true);
    warn("");
    try {
      const r = await api<{ otp?: boolean; recovery?: string }>("auth", input);
      if (r.otp) challenge(true);
      else if (r.recovery) save(r.recovery);
      else await onDone();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    if (method !== "login" && fields.password !== fields.confirm) {
      warn("Passwords don’t match.");
      return;
    }
    delete fields.confirm;
    void send({ ...fields, method, secret: secret || undefined });
  }
  if (recovery)
    return (
      <div className="account-form">
        <KeyRound aria-hidden="true" />
        <h3>Save your recovery code</h3>
        <p>
          Keep this private in your password manager. You’ll need it to reset
          your password. It works once and won’t be shown again.
        </p>
        <code>{recovery}</code>
        <button
          type="button"
          className="secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(recovery);
              mark(true);
            } catch {
              warn("Select and copy the code above.");
            }
          }}
        >
          <Copy size={16} />
          {copied ? "Copied" : "Copy recovery code"}
        </button>
        {error && <p role="alert">{error}</p>}
        <button type="button" className="primary wide" onClick={onDone}>
          I saved my code · Continue
        </button>
      </div>
    );
  return (
    <form key={method} onSubmit={submit} className="account-form">
      {method === "login" ? (
        <p>
          {staff
            ? "Use your restaurant staff account."
            : "Sign in to keep your cart and save your favourite dishes."}
        </p>
      ) : (
        <h3>{actions[method]}</h3>
      )}
      {method === "setup" && (
        <>
          <p>
            Only the restaurant owner can activate the first account. Use a
            separate email from your customer account.
          </p>
          <label>
            Owner setup code
            <input
              required
              name="invite"
              type="password"
              autoComplete="off"
              maxLength={100}
            />
          </label>
        </>
      )}
      {method === "register" && (
        <label>
          Pickup name
          <input required name="name" autoComplete="name" maxLength={70} />
        </label>
      )}
      <label>
        Email
        <input
          required
          type="email"
          name="email"
          autoComplete="username"
          autoCapitalize="none"
          maxLength={254}
        />
      </label>
      {method === "reset" && (
        <label>
          Recovery code
          <input
            required
            name="recovery"
            type="password"
            autoComplete="off"
            maxLength={100}
          />
        </label>
      )}
      <label>
        {method === "reset" ? "New password" : "Password"}
        <span className="password-field">
          <input
            required
            type={visible ? "text" : "password"}
            name="password"
            minLength={12}
            maxLength={128}
            autoComplete={
              method === "login" ? "current-password" : "new-password"
            }
          />
          <button
            type="button"
            aria-label={visible ? "Hide password" : "Show password"}
            className="circle"
            onClick={() => reveal(!visible)}
          >
            {visible ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        </span>
      </label>
      {method !== "login" && (
        <>
          <small>Use at least 12 characters.</small>
          <label>
            Confirm password
            <input
              name="confirm"
              required
              type="password"
              autoComplete="new-password"
              maxLength={128}
            />
          </label>
        </>
      )}
      {method === "setup" && (
        <>
          <button
            type="button"
            className="secondary"
            onClick={async () => {
              if (secret) return setSecret("");
              const { Secret } = await import("otpauth");
              setSecret(new Secret({ size: 20 }).base32);
            }}
          >
            <ShieldCheck size={18} />
            {secret ? "Skip two-step verification" : "Add authenticator app"}
          </button>
          {secret && (
            <>
              <p>
                In your authenticator app, add this setup key as a time-based
                account. Then enter the six-digit code.
              </p>
              <code>{secret}</code>
            </>
          )}
        </>
      )}
      {(otp || secret) && (
        <label>
          Authenticator code
          <input
            required
            name="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="primary wide">
        {busy ? "Please wait…" : otp ? "Verify and sign in" : actions[method]}
      </button>
      {method === "login" ? (
        <>
          {google && (
            <GoogleButton
              clientId={google}
              submit={(token) => void send({ method: "google", token })}
            />
          )}
          <div className="access-links">
            <button
              type="button"
              disabled={busy}
              onClick={() => change("reset")}
            >
              Forgot password?
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => change(staff ? "setup" : "register")}
            >
              {staff ? "Set up owner" : "Create account"}
            </button>
          </div>
        </>
      ) : (
        <button type="button" disabled={busy} onClick={() => change("login")}>
          Back to sign in
        </button>
      )}
    </form>
  );
}
