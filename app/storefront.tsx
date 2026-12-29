"use client";
import { shopName } from "../lib/brand";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Clock3,
  Heart,
  MapPin,
  ReceiptText,
  Store,
  ShoppingBag,
  Star as Rating,
  Trash2,
} from "lucide-react";
import {
  active,
  calendar,
  entries,
  groups,
  money,
  portions,
  reference,
  review,
  slotProblem,
  time,
  totals,
  type Cart,
  type Food,
  type Menu,
  type Profile,
  type Ticket,
} from "../lib/types";
import { Gallery, PickupPicker } from "./choices";
import { useQuestion } from "./glass";
import { PickupReceipt } from "./receipt";
import { Hero } from "./hero";
import {
  api,
  subscribe,
  Brand,
  OrderIdentity,
  FlutedPhoto,
  Sheet,
  SignIn,
  Star,
  Step,
  type Identity,
} from "./ui";
function Bills({
  bill,
  c,
}: {
  bill: {
    subtotal: number;
    inclusive: boolean;
    tax: number;
    charge: number;
    total: number;
  };
  c: { currency: string; locale: string };
}) {
  return (
    <div className="bill stack">
      <div className="between">
        Subtotal<b>{money(bill.subtotal, c)}</b>
      </div>
      {bill.tax > 0 && (
        <div className="between">
          Tax {bill.inclusive ? "(included)" : ""}
          <b>{money(bill.tax, c)}</b>
        </div>
      )}
      {bill.charge > 0 && (
        <div className="between">
          Mandatory charge<b>{money(bill.charge, c)}</b>
        </div>
      )}
      <strong className="between">
        Total<span>{money(bill.total, c)}</span>
      </strong>
    </div>
  );
}
const guest: Profile = { user: null, orders: [], favorites: [] };
const titles: Record<string, string> = {
  cart: "Your cart",
  slots: "Pickup time",
  login: "Sign in",
  account: "Your account",
  orders: "My orders",
  detail: "Dish details",
  review: "Review & pay",
  ticket: "Your pickup",
  location: "Store pickup",
  saved: "Saved dishes",
};
function localCart(key: string): Cart {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}");
  } catch {
    return {};
  }
}
export default function Storefront({
  initial,
  glassCards,
  menuPreview,
  auth,
}: {
  initial: Menu;
  glassCards: boolean;
  menuPreview: boolean;
  auth: Identity;
}) {
  const { ask, confirmation } = useQuestion();
  const [m, menu] = useState(initial),
    [profile, me] = useState(guest),
    [cart, basket] = useState<Cart>({}),
    [panel, open] = useState(""),
    [after, redirect] = useState(""),
    [filter, choose] = useState(0),
    [dish, focus] = useState(1),
    [slot, select] = useState(""),
    [key, order] = useState(""),
    [pickup, name] = useState(""),
    [busy, lock] = useState(false),
    [error, warn] = useState(""),
    [stale, offline] = useState(false),
    [note, say] = useState(""),
    [clock, now] = useState(m.now);
  const revision = useRef(""),
    idem = useRef(""),
    loaded = useRef(false),
    saveQueue = useRef(Promise.resolve()),
    current = useRef(initial),
    serverOffset = useRef(0),
    pending = useRef(0);
  const { user, orders, favorites } = profile,
    c = m.settings,
    lines = entries(cart),
    n = lines.reduce((s, l) => s + l.qty, 0),
    bill = totals(
      lines.reduce((s, l) => s + l.qty * l.price, 0),
      c,
    );
  const food = (id: number) => m.foods.find((f) => f.id === id);
  const selected = food(dish),
    windowSlot = m.slots.find((s) => s.id === slot),
    ticket = orders.find((t) => t.id === key),
    unresolved = orders.find(
      (t) => t.state === "held" || t.outcome === "checking",
    ),
    ongoing = unresolved || orders.find(active);
  const eligible = m.slots.filter((s) => !slotProblem(m, s, lines));
  const invalid = lines.some((l) => {
    const f = food(l.dish);
    return (
      !f ||
      f.message ||
      f.left < l.qty ||
      f.price !== l.price ||
      f.name !== l.name
    );
  });
  const ready = !!(n && n <= c.max && !invalid && eligible.length && !stale);
  const demo = m.mode === "demo";
  const isToday = m.day === m.today;
  const browsing = m.mode === "hosted" && !m.published;
  const slotLabel = (
    s: { start: string; end: string },
    zone: Pick<Menu["settings"], "zone" | "locale"> = c,
  ) => time(s.start, zone) + " – " + time(s.end, zone);
  function show(s: string) {
    warn("");
    say("");
    if (["orders", "account", "saved", "review"].includes(s) && !user) {
      redirect(s);
      open("login");
    } else open(s);
  }
  function close() {
    show("");
    if (location.search.includes("order="))
      history.replaceState(null, "", "/" + location.hash);
  }
  function receipt(id: string) {
    order(id);
    show("ticket");
    history.replaceState(null, "", "/?order=" + id + location.hash);
  }
  function detail(f: Food) {
    focus(f.id);
    show("detail");
  }
  function put(next: Cart) {
    basket(next);
    localStorage.setItem("sb:" + (user?.id || "guest"), JSON.stringify(next));
    if (user?.role === "customer")
      saveQueue.current = saveQueue.current
        .then(async () => {
          await api("cart", next);
        })
        .catch(() => say("Cart saved on this device only."));
  }
  function update(f: Food, num: number) {
    const next = { ...cart };
    if (num) next[f.id] = { qty: num, price: f.price, name: f.name };
    else delete next[f.id];
    put(next);
  }
  function remove(id: number) {
    const next = { ...cart };
    delete next[id];
    put(next);
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const fetchMenu = useCallback(async (date?: string) => {
    const count = ++pending.current;
    try {
      let next = await api<Menu>("menu", date);
      if (pending.current !== count) return;
      if (next.day < next.today) next = await api<Menu>("menu");
      current.current = next;
      serverOffset.current = next.now - Date.now();
      now(next.now);
      menu(next);
      offline(false);
    } catch {
      if (count === pending.current) offline(true);
    }
  }, []);
  const fetchMe = useCallback(
    async (init = false) => {
      const p = menuPreview ? guest : await api<Profile>("me");
      me(p);
      if (init || !loaded.current) {
        const key = "sb:" + (p.user?.id || "guest");
        const local = localCart(key);
        basket(Object.keys(local).length ? local : p.user?.cart || {});
        name(p.user?.name || "");
        const id = new URLSearchParams(location.search).get("order");
        if (id && !menuPreview) {
          order(id);
          redirect("ticket");
          open(p.user ? "ticket" : "login");
        }
        loaded.current = true;
      }
      const paid = p.orders.find(
        (t) =>
          (t.outcome === "paid" || t.outcome === "unpaid") &&
          t.id === localStorage.getItem("sb:pay"),
      );
      if (paid && p.user) {
        localStorage.removeItem("sb:pay");
        localStorage.removeItem("sb:" + p.user.id);
        basket({});
        select("");
      }
      return p;
    },
    [menuPreview],
  );
  useEffect(() => {
    serverOffset.current = initial.now - Date.now();
    fetchMe(true).catch(() => offline(true));
    const refresh = async () => {
      if (document.hidden) return;
      await fetchMenu(current.current.day);
      if (!menuPreview) await fetchMe().catch(() => offline(true));
    };
    const off = () => offline(true);
    const stop = menuPreview || auth.accounts ? () => {} : subscribe(refresh),
      timer = setInterval(
        refresh,
        menuPreview ? 30000 : auth.accounts ? 7000 : 4000,
      ),
      tick = setInterval(() => now(Date.now() + serverOffset.current), 1000);
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("offline", off);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stop();
      clearInterval(timer);
      clearInterval(tick);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", off);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [initial.now, fetchMe, fetchMenu, menuPreview, auth.accounts]);
  useEffect(() => {
    if (
      !["slots", "review", "ticket"].includes(panel) ||
      user ||
      !loaded.current
    )
      return;
    if (panel === "slots") return;
    redirect(panel);
    open("login");
  }, [panel, user]);
  async function signedIn() {
    const p = await fetchMe();
    if (!p.user) return;
    const saved = p.user.cart,
      merged = { ...saved };
    let overlap = false;
    for (const l of lines) {
      if (
        saved[l.dish] &&
        (saved[l.dish].qty !== l.qty ||
          saved[l.dish].price !== l.price ||
          saved[l.dish].name !== l.name)
      )
        overlap = true;
      merged[l.dish] = cart[l.dish];
    }
    basket(merged);
    name(p.user.name);
    localStorage.setItem("sb:" + p.user.id, JSON.stringify(merged));
    localStorage.removeItem("sb:guest");
    if (p.user.role === "customer") await api("cart", merged);
    if (overlap || entries(merged).length !== lines.length) {
      say(
        "Saved dishes merged. This device’s quantities take priority. Review your cart.",
      );
      open(after === "review" ? "cart" : after);
    } else open(after || "account");
    if (after === "save" && selected) {
      open("detail");
      await api("save", { id: dish, saved: true });
      await fetchMe();
    }
  }
  function favorite(f: Food) {
    if (!user) {
      focus(f.id);
      redirect("save");
      open("login");
      return;
    }
    run(async () => {
      await api("save", { id: f.id, saved: !favorites.includes(f.id) });
      await fetchMe();
    });
  }
  function step(f: Food) {
    if (browsing && !cart[f.id]) return null;
    return (
      <Step
        name={f.name}
        qty={cart[f.id]?.qty || 0}
        set={(num) => update(f, num)}
        max={stale || f.message ? 0 : Math.min(f.left, c.max)}
      />
    );
  }
  function availability(f: Food) {
    return (
      <span className={"stock " + (f.message || f.left <= c.low ? "low" : "")}>
        <span className="dot" />
        {stale ? "Checking availability" : f.message || portions(f.left, c.low)}
      </span>
    );
  }
  function datePicker() {
    return m.days.some((date) => date !== m.day) || !isToday ? (
      <label className="date">
        <CalendarDays size={17} />
        <select
          aria-label="Service date"
          value={m.day}
          onChange={(e) => {
            select("");
            choose(0);
            fetchMenu(e.target.value);
          }}
        >
          {[...new Set([m.today, ...m.days])].map((d) => (
            <option key={d} value={d}>
              {calendar(d)}
            </option>
          ))}
        </select>
      </label>
    ) : (
      <span>{calendar(m.day)}</span>
    );
  }
  function saveButton(f: Food) {
    if (menuPreview) return null;
    return (
      <button
        className="circle save"
        disabled={busy}
        onClick={() => favorite(f)}
        aria-label={"Save " + f.name}
        aria-pressed={favorites.includes(f.id)}
      >
        <Heart
          size={20}
          fill={favorites.includes(f.id) ? "currentColor" : "none"}
        />
      </button>
    );
  }
  function summary(t: Ticket) {
    return (
      <button
        className="order-line between"
        key={t.id}
        onClick={() => receipt(t.id)}
      >
        <span className="order-overview">
          <OrderIdentity ticket={t} />
          <b>{t.refund || t.status || t.outcome}</b>
          <span>
            {calendar(t.day)} · {time(t.start, t.snapshot)}
          </span>
        </span>
        <ChevronRight />
      </button>
    );
  }
  async function submitBooking() {
    if (!ready || !slot || !user) return;
    const stamp = review(m, lines, slot, pickup.trim());
    if (revision.current !== stamp) {
      revision.current = stamp;
      idem.current = crypto.randomUUID();
    }
    await saveQueue.current;
    const r = await api<{ id: string }>(auth.accounts ? "book" : "hold", {
      day: m.day,
      slot,
      pickup: pickup.trim(),
      lines,
      idem: idem.current,
      revision: stamp,
    });
    localStorage.setItem("sb:pay", r.id);

    if (auth.accounts) {
      basket({});
      select("");
      idem.current = "";
      revision.current = "";
      localStorage.removeItem("sb:" + user.id);
    }
    receipt(r.id);
    const p = await fetchMe();
    await fetchMenu(m.day);
    const url = p.orders.find((x) => x.id === r.id && x.state === "held")?.url;
    if (url && !demo) location.assign(url);
  }
  function resolve(method: string) {
    run(async () => {
      await api("resolve", { id: key, method });
      await fetchMe();
      await fetchMenu(m.day);
    });
  }
  function orderView(t: Ticket) {
    const seconds = Math.max(
      0,
      Math.ceil((Date.parse(t.expires) - clock) / 1000),
    );
    const check = t.outcome === "checking" || t.state === "held",
      booked = t.outcome === "paid" || t.outcome === "unpaid",
      printed = !check && booked && active(t) && !!t.code;
    const s = { ...t.snapshot, currency: t.currency };
    return (
      <>
        {check ? (
          <div className="notice stack">
            {t.state === "held" && seconds > 0 && (
              <b>
                Held for {Math.floor(seconds / 60)}:
                {String(seconds % 60).padStart(2, "0")} · {time(t.expires, s)}{" "}
                expiry
              </b>
            )}
            {demo && seconds > 0 && t.state === "held" ? (
              <>
                <h3>Test payment</h3>
                <p>Local simulation. No real money will move.</p>
                <button
                  className="primary"
                  disabled={busy || stale}
                  onClick={() => resolve("pay")}
                >
                  Complete test payment
                </button>
                <button disabled={busy} onClick={() => resolve("fail")}>
                  Simulate failed payment
                </button>
              </>
            ) : (
              <>
                <p>We’re checking your payment. Please don’t pay again.</p>
                {seconds > 0 && t.url && (
                  <a className="primary" href={t.url}>
                    Resume Stripe Checkout
                  </a>
                )}
              </>
            )}
            <button
              className="secondary"
              disabled={busy}
              onClick={() => resolve("check")}
            >
              Check status
            </button>
            {t.state === "held" && seconds > 0 && (
              <button disabled={busy} onClick={() => resolve("cancel")}>
                Cancel checkout
              </button>
            )}
          </div>
        ) : !booked ? (
          <div className="notice stack">
            <strong>Payment {t.outcome}. No booking made.</strong>
            <button
              className="primary"
              onClick={() => {
                idem.current = "";
                revision.current = "";
                show("cart");
              }}
            >
              Review cart
            </button>
          </div>
        ) : (
          <>
            {t.status !== "Confirmed" && (
              <h3>{t.status || "Unable to fulfil pickup"}</h3>
            )}
            {active(t) && (
              <>
                <div className="progress">
                  {[
                    "Confirmed",
                    "Preparing",
                    "Ready for pickup",
                    "Collected",
                  ].map((text, i, arr) => (
                    <span key={text} data-on={arr.indexOf(t.status) >= i}>
                      {text}
                    </span>
                  ))}
                </div>
                {printed ? (
                  <PickupReceipt
                    key={t.id}
                    ticket={t}
                    demo={demo}
                    windowLabel={slotLabel(t, s)}
                  />
                ) : (
                  <p role="status">Checking your pickup code…</p>
                )}
              </>
            )}
            {t.note && <p role="alert">Kitchen update · {t.note}</p>}
          </>
        )}
        {!printed && (
          <b>
            {reference(t.id)} · {demo ? "Test · " : ""}
            {t.outcome}
          </b>
        )}
        {t.refund && (
          <div className="notice">
            Refund · {t.refund}
            <p>{t.reason}</p>
          </div>
        )}
        <p>
          {!printed && (
            <>
              {calendar(t.day)} · {slotLabel(t, s)}
              <br />
            </>
          )}
          {s.address}
          <br />
          {s.instructions}
        </p>
        <div className="between">
          {s.map && (
            <a className="link" href={s.map} target="_blank" rel="noreferrer">
              Directions ↗
            </a>
          )}
          <span>{s.contact}</span>
        </div>
        <p>
          {t.pickup} · {t.email}
        </p>
        {t.lines.map((l) => (
          <div key={l.dish}>
            <div className="between">
              {l.qty} × {l.name}
              <b>{money(l.qty * l.price, s)}</b>
            </div>
            {t.status === "Collected" && (
              <div className="row">
                {[1, 2, 3, 4, 5].map((value) => (
                  <button
                    key={value}
                    aria-label={"Rate " + l.name + " " + value + " stars"}
                    onClick={() =>
                      run(async () => {
                        await api("rating", {
                          id: t.id,
                          dish: l.dish,
                          stars: value,
                        });
                        await fetchMe();
                      })
                    }
                  >
                    <Rating
                      size={21}
                      fill={
                        (t.ratings[l.dish] || 0) >= value ? "orange" : "none"
                      }
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        <Bills bill={s} c={s} />
        <small>
          {s.cancel} {s.missed}
        </small>
        {t.status === "Confirmed" &&
          s.cancelBefore >= 0 &&
          clock < Date.parse(t.start) - s.cancelBefore * 60000 && (
            <button
              className="link"
              onClick={() =>
                run(async () => {
                  const reason = await ask({
                    title: "Cancel order?",
                    message:
                      t.outcome === "unpaid"
                        ? "This cancels the whole booking and releases the portions. Enter a reason to confirm."
                        : "This cancels the whole order and requests a refund. Enter a reason to confirm.",
                    reason: true,
                    action: "Cancel order",
                    dismiss: "Keep order",
                  });
                  if (reason) {
                    await api("change", {
                      id: t.id,
                      action: "Cancelled",
                      confirmed: true,
                      reason,
                    });
                    await fetchMe();
                    await fetchMenu(m.day);
                  }
                })
              }
            >
              Cancel order
            </button>
          )}
        {!check && booked && (
          <button
            className="secondary"
            onClick={() => {
              const next = { ...cart };
              for (const l of t.lines) {
                const f = food(l.dish);
                next[l.dish] = {
                  qty: l.qty,
                  name: f?.name || l.name,
                  price: f?.price || l.price,
                };
              }
              put(next);
              show("cart");
              say(
                "Review today’s prices and stock. Reordered quantities replace matching items.",
              );
            }}
          >
            Reorder at current prices
          </button>
        )}
        <button onClick={() => show("orders")}>My orders</button>
      </>
    );
  }
  const back =
    panel === "review"
      ? () => show("slots")
      : panel === "slots"
        ? () => show("cart")
        : undefined;
  const title =
    panel === "ticket" && ticket?.status === "Confirmed"
      ? "Pickup confirmed"
      : auth.accounts && panel === "review"
        ? "Review booking"
        : titles[panel] || "Sign in";
  return (
    <>
      {confirmation}
      <a href="#menu" className="skip">
        Skip to menu
      </a>
      <Hero
        menuPreview={menuPreview}
        m={m}
        count={n}
        user={ongoing ? "track" : user?.id || ""}
        show={show}
        detail={detail}
        stale={stale}
        track={() => ongoing && receipt(ongoing.id)}
      />
      <div className="menu-section">
        <main
          id="menu"
          className="wrap"
          data-cards={glassCards ? "glass" : "classic"}
        >
          <div className="menu-head between">
            <div>
              <h2>
                {browsing
                  ? "Our menu"
                  : isToday
                    ? "Today’s menu"
                    : "Pickup menu"}
                <Star size={26} />
              </h2>
              <div className="meta row">
                {datePicker()}
                <span>·</span>
                {stale
                  ? "Checking availability"
                  : m.blocked
                    ? m.foods.length +
                      (m.foods.length === 1
                        ? " dish on menu"
                        : " dishes on menu")
                    : m.foods.filter((f) => !f.message).length +
                      " dishes available"}
              </div>
            </div>
            <div className="filters row">
              {groups.map(
                (g, i) =>
                  (i !== 4 || m.foods.some((f) => f.category === i)) && (
                    <button
                      key={g}
                      aria-pressed={filter === i}
                      onClick={() => choose(i)}
                    >
                      {g}
                    </button>
                  ),
              )}
            </div>
          </div>
          {m.blocked && (
            <p className="notice">
              {browsing
                ? m.days.length
                  ? "Pickup is unavailable today. Choose a different date to see the pickup menu."
                  : "Browse our dishes now. Pickup times haven’t been posted yet."
                : m.blocked + "."}{" "}
              {c.contact}
            </p>
          )}
          {stale && (
            <p className="notice">
              Connection interrupted. Booking is disabled.{" "}
              <button onClick={() => fetchMenu(m.day)}>Retry</button>
            </p>
          )}
          {error && !panel && <p role="alert">{error}</p>}
          <Gallery
            key={
              m.day + ":" + filter + ":" + m.foods.map((f) => f.id).join(",")
            }
            foods={m.foods.filter((f) => !filter || f.category === filter)}
            m={m}
            step={step}
            saveButton={saveButton}
            detail={detail}
            availability={availability}
          >
            {m.foods
              .filter((f) => !filter || f.category === filter)
              .map((f) => (
                <article key={f.id} className="card">
                  {glassCards ? (
                    <button
                      className="photo"
                      aria-label={"View details for " + f.name}
                      onClick={() => detail(f)}
                    >
                      <img src={f.photo} alt={f.alt} loading="lazy" />
                    </button>
                  ) : (
                    <FlutedPhoto f={f} />
                  )}
                  {saveButton(f)}
                  {(f.special || f.id === 1) && (
                    <div className="tag">
                      <Star size={14} />
                      {f.special ? "Special today" : "Signature"}
                    </div>
                  )}
                  <div className="description">
                    <div className="between">
                      <button onClick={() => detail(f)}>
                        <h3>{f.name}</h3>
                      </button>
                      <b>{money(f.price, c)}</b>
                    </div>
                    <div className="between">
                      {availability(f)}
                      {step(f)}
                    </div>
                  </div>
                </article>
              ))}
          </Gallery>
          {!m.foods.some((f) => !filter || filter === f.category) && (
            <p className="notice">
              {browsing ? "No dishes to show." : "Not cooking today."}{" "}
              {filter > 0 && (
                <button onClick={() => choose(0)}>See all dishes</button>
              )}
            </p>
          )}
        </main>
        <footer
          className="wrap store-footer"
          data-cart={n > 0}
          data-preview={menuPreview}
        >
          <Brand />
          {auth.accounts && <small>Online pickup · No payment required</small>}
          {(demo || menuPreview) && (
            <small>
              {menuPreview
                ? "Menu preview · Checkout unavailable"
                : "Local demo · Test payments"}
            </small>
          )}
          <nav aria-label="Pickup and orders">
            <button onClick={() => show("location")}>
              <MapPin size={17} /> Pickup details
            </button>
            {!menuPreview && (
              <>
                <button onClick={() => show("orders")}>
                  <ReceiptText size={17} /> My orders
                </button>
                <a href={auth.accounts ? "/admin" : "/staff"}>
                  <Store size={17} /> {auth.accounts ? "Admin" : "Staff"}
                </a>
              </>
            )}
          </nav>
        </footer>
      </div>
      {n > 0 && !panel && (
        <button className="floating between" onClick={() => show("cart")}>
          <ShoppingBag size={20} />
          {n} {n === 1 ? "portion" : "portions"} · {money(bill.subtotal, c)}
          <b>View cart →</b>
        </button>
      )}
      {panel && (
        <Sheet key={panel} title={title} onClose={close} back={back}>
          {error && <p role="alert">{error}</p>}
          {note && <p className="notice">{note}</p>}
          {stale && (
            <p role="alert">Checking availability. Reconnect to continue.</p>
          )}
          {panel === "login" && (
            <SignIn auth={auth} demo={demo} onDone={() => run(signedIn)} />
          )}
          {panel === "location" && (
            <>
              <h3>{shopName}</h3>
              <p>
                {c.address ||
                  (auth.accounts ? "Pickup details will be posted here." : "")}
              </p>
              <p>{c.instructions}</p>
              <p hidden={auth.accounts && !c.address}>
                {c.open} – {c.close} · {c.zone}
                <br />
                {c.contact}
              </p>
              {c.map && (
                <a
                  className="link"
                  href={c.map}
                  target="_blank"
                  rel="noreferrer"
                >
                  Get directions ↗
                </a>
              )}
              {(demo || menuPreview) && (
                <small>Sample location and hours</small>
              )}
              {!browsing && (
                <button className="primary" onClick={() => show("slots")}>
                  View pickup times
                </button>
              )}
            </>
          )}
          {panel === "detail" &&
            (selected ? (
              <>
                <img src={selected.photo} alt={selected.alt} className="full" />
                <div className="between relative">
                  <h3>{selected.name}</h3>
                  {saveButton(selected)}
                </div>
                <strong>{money(selected.price, c)} per portion</strong>
                {availability(selected)}
                {auth.accounts && m.published && (
                  <small>
                    Pickup from {selected.pickupFrom} to {selected.pickupTo} ·{" "}
                    {c.zone}
                  </small>
                )}
                {selected.description && <p>{selected.description}</p>}
                {(["ingredients", "dietary", "allergens"] as const).map(
                  (k) =>
                    selected[k] && (
                      <p key={k}>
                        <b className="capitalize">{k}</b>
                        <br />
                        {selected[k]}
                      </p>
                    ),
                )}
                {(!selected.ingredients ||
                  !selected.dietary ||
                  !selected.allergens) && (
                  <p className="dish-note">
                    For questions about ingredients, dietary needs or allergens,
                    please ask the counter before ordering.
                  </p>
                )}
                <div className="between">
                  {step(selected)}
                  <button className="primary" onClick={() => show("cart")}>
                    View cart <ArrowRight size={17} />
                  </button>
                </div>
              </>
            ) : (
              <p>Not cooking today</p>
            ))}
          {panel === "account" && user && (
            <>
              <p>{user.email}</p>
              <label>
                Pickup name
                <input value={pickup} onChange={(e) => name(e.target.value)} />
              </label>
              <button
                className="secondary"
                onClick={() =>
                  run(async () => {
                    await api("name", pickup);
                    say("Name updated.");
                  })
                }
              >
                Update name
              </button>
              <button onClick={() => show("orders")}>My orders</button>
              <button onClick={() => show("saved")}>Saved dishes</button>
              {user.role !== "customer" && (
                <a className="link" href="/staff">
                  Staff workspace
                </a>
              )}
              <button
                onClick={() =>
                  run(async () => {
                    await saveQueue.current;
                    await api("logout");
                    localStorage.removeItem("sb:" + user.id);
                    me(guest);
                    basket({});
                    name("");
                    select("");
                    close();
                  })
                }
              >
                Sign out
              </button>
            </>
          )}
          {panel === "saved" && (
            <>
              {m.foods
                .filter((f) => favorites.includes(f.id))
                .map((f) => (
                  <div key={f.id} className="between">
                    <button onClick={() => detail(f)}>{f.name}</button>
                    {step(f)}
                  </div>
                ))}
              {!favorites.length && <p>Tap the heart on a dish to save it.</p>}
            </>
          )}
          {panel === "orders" && (
            <>
              {!orders.length && <p>No orders yet.</p>}
              {orders
                .filter((t) => active(t) || t.state === "held")
                .map(summary)}
              <h3>History</h3>
              {orders
                .filter((t) => !active(t) && t.state !== "held")
                .map(summary)}
              <button className="secondary" onClick={() => show("account")}>
                Your account
              </button>
            </>
          )}
          {panel === "ticket" &&
            (ticket ? (
              orderView(ticket)
            ) : (
              <p>
                Checking your order.{" "}
                <button onClick={() => show("orders")}>My orders</button>
              </p>
            ))}
          {panel === "cart" && (
            <>
              {unresolved && (
                <button
                  className="primary"
                  onClick={() => receipt(unresolved.id)}
                >
                  Check pending payment
                </button>
              )}
              {!n ? (
                <>
                  <p>Add a dish to start your order.</p>
                  <a className="primary" href="#menu" onClick={close}>
                    Browse menu
                  </a>
                  <button onClick={() => show("slots")}>
                    View pickup times
                  </button>
                </>
              ) : (
                <>
                  {lines.map((l) => {
                    const f = food(l.dish),
                      changed = f && (f.price !== l.price || f.name !== l.name);
                    return (
                      <div key={l.dish} className="cart-item">
                        <div className="between">
                          <b>{l.name}</b>
                          <button
                            aria-label={"Remove " + l.name}
                            onClick={() => remove(l.dish)}
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                        <div className="between">
                          <span>{money(l.price * l.qty, c)}</span>
                          {f ? step(f) : l.qty}
                        </div>
                        {!f || f.message ? (
                          <p role="alert">
                            {f?.message || "Not cooking today"}
                          </p>
                        ) : f.left < l.qty ? (
                          <button
                            className="link"
                            onClick={() => update(f, f.left)}
                          >
                            Only {f.left} left. Change quantity to {f.left}?
                          </button>
                        ) : (
                          <>
                            {availability(f)}
                            {auth.accounts && (
                              <small>
                                Pickup {f.pickupFrom} – {f.pickupTo}
                              </small>
                            )}
                          </>
                        )}
                        {f && changed && (
                          <button
                            className="link"
                            onClick={() => update(f, l.qty)}
                          >
                            Accept {f.name} at {money(f.price, c)} each
                          </button>
                        )}
                      </div>
                    );
                  })}
                  <Bills bill={{ ...bill, inclusive: c.inclusive }} c={c} />
                  <small>
                    {auth.accounts
                      ? "Portions are reserved when you confirm your booking."
                      : "Food is only held when you proceed to payment."}
                  </small>
                  {n > c.max && (
                    <p role="alert">Limit of {c.max} portions per order.</p>
                  )}
                  {!eligible.length && (
                    <p role="alert">
                      No common pickup time fits this cart. Try another date or
                      book dishes separately.
                    </p>
                  )}
                  {datePicker()}
                  <button
                    className="primary"
                    disabled={!ready || !!unresolved}
                    onClick={() => show("slots")}
                  >
                    Choose pickup time <Clock3 size={18} />
                  </button>
                </>
              )}
            </>
          )}
          {panel === "slots" && (
            <>
              {datePicker()}
              <p>
                {c.address && c.address + " · "}
                {c.zone}
              </p>
              {!eligible.length && (
                <p>
                  No pickup times left for this selection. Try another published
                  date or fewer portions.
                </p>
              )}
              <PickupPicker
                key={m.day}
                m={m}
                lines={lines}
                select={select}
                selected={slot}
              />
              {slot && !eligible.some((s) => s.id === slot) && (
                <p role="alert">
                  This time is no longer available. Choose another.
                </p>
              )}
              {n && menuPreview ? (
                <>
                  <p className="notice">
                    Menu preview only. Your cart stays on this device. Pickup
                    times are not reserved.
                  </p>
                  <button className="primary" onClick={() => show("cart")}>
                    Back to cart
                  </button>
                </>
              ) : n ? (
                <button
                  className="primary"
                  disabled={!ready || !eligible.some((s) => s.id === slot)}
                  onClick={() => show("review")}
                >
                  {user ? "Review order" : "Sign in to continue"}
                </button>
              ) : (
                <a href="#menu" className="primary" onClick={close}>
                  Choose dishes
                </a>
              )}
            </>
          )}
          {panel === "review" && user && (
            <>
              <p>
                {auth.accounts
                  ? "Pickup only · No payment required. Confirming sends your order to the kitchen."
                  : "Pickup only · Online payment required"}
              </p>
              <strong>
                {calendar(m.day)} ·{" "}
                {windowSlot ? slotLabel(windowSlot) : "Time expired"}
              </strong>
              <p>{c.address}</p>
              <label>
                Pickup name
                <input
                  value={pickup}
                  autoComplete="name"
                  maxLength={70}
                  onChange={(e) => name(e.target.value)}
                />
              </label>
              <span>{user.email}</span>
              {lines.map((l) => (
                <div key={l.dish} className="between">
                  {l.qty} × {l.name}
                  <b>{money(l.qty * l.price, c)}</b>
                </div>
              ))}
              <Bills bill={{ ...bill, inclusive: c.inclusive }} c={c} />
              <small>
                {c.cancel} {c.missed}
              </small>
              {(!ready || !eligible.some((s) => s.id === slot)) && (
                <button className="link" onClick={() => show("cart")}>
                  Your selection changed. Review cart
                </button>
              )}
              {demo && <p className="notice">Local demo · Test payment only</p>}
              {user.role !== "customer" && (
                <p role="alert">Switch to a customer account before paying.</p>
              )}
              {unresolved ? (
                <button
                  className="primary"
                  onClick={() => receipt(unresolved.id)}
                >
                  Check pending payment
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={
                    user.role !== "customer" ||
                    busy ||
                    !ready ||
                    !pickup.trim() ||
                    !eligible.some((s) => s.id === slot)
                  }
                  onClick={() => run(submitBooking)}
                >
                  {busy
                    ? "Checking…"
                    : auth.accounts
                      ? "Confirm booking"
                      : "Pay " + money(bill.total, c) + " & book"}
                </button>
              )}
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
