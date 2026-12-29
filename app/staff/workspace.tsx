"use client";
import {
  useCallback,
  useState,
  useEffect,
  useRef,
  type FormEvent,
} from "react";
import { useQuestion } from "../glass";
import { DishEditor } from "./dish-editor";
import { Planner } from "./planner";
import "./planner.css";
import {
  Brand,
  OrderIdentity,
  api,
  subscribe,
  SignIn,
  Sheet,
  type Identity,
} from "../ui";
import {
  active,
  time,
  calendar,
  reference,
  money,
  type Staff,
  type Food,
  type Person,
  type Profile,
  type Ticket,
  type Settings,
} from "../../lib/types";
import { ClipboardList, Clock3, Minus, Plus, Pause, Play } from "lucide-react";
import { Table, saveCsv, type Report } from "./tables";
import { SalesReport } from "./sales";
function getForm(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(
    [...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]),
  );
}
function Fields({
  fields,
  object,
}: {
  fields: Record<string, string>;
  object: object;
}) {
  return (
    <div className="fields">
      {Object.entries(fields).map(([k, label]) => {
        const v = object[k as keyof typeof object] as string | number | boolean;
        return (
          <label key={k}>
            {label}
            {typeof v === "boolean" ? (
              <input name={k} type="checkbox" defaultChecked={v} />
            ) : (
              <input
                name={k}
                type={typeof v === "number" ? "number" : "text"}
                defaultValue={v}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}
function convert<T extends object>(
  o: T,
  values: Record<string, string>,
  fields: Record<string, string>,
) {
  return {
    ...o,
    ...Object.fromEntries(
      Object.keys(fields).map((k) => [
        k,
        typeof o[k as keyof T] === "boolean"
          ? !!values[k]
          : typeof o[k as keyof T] === "number"
            ? Number(values[k])
            : values[k],
      ]),
    ),
  };
}
const allSettings = {
  address: "Pickup address",
  contact: "Contact",
  map: "Map link (https)",
  instructions: "Pickup instructions",
  zone: "Time zone",
  currency: "Currency",
  locale: "Locale",
  open: "Opens (HH:mm)",
  close: "Closes (HH:mm or 24:00)",
  closures: "Closures (YYYY-MM-DD, separated by spaces)",
  interval: "Window minutes",
  lead: "Prep minutes",
  cutoff: "Extra cutoff minutes",
  hold: "Checkout hold minutes",
  orders: "Orders per window",
  portions: "Portions per window",
  max: "Portions per booking",
  low: "Low-stock threshold",
  tax: "Tax in basis points",
  inclusive: "Tax included",
  charge: "Mandatory fee in minor units",
  cancelBefore: "Cancellation cutoff minutes (-1 disables)",
  cancel: "Cancellation terms",
  missed: "No-show policy",
  retention: "Sent notification retention in days",
  enabled: "Enable configured bookings",
};
function preview(c: Settings) {
  const minutes = (s: string) =>
      Number(s.split(":")[0]) * 60 + Number(s.split(":")[1]),
    fmt = (n: number) =>
      String(Math.floor(n / 60)).padStart(2, "0") +
      ":" +
      String(n % 60).padStart(2, "0");
  const result = [];
  for (
    let n = minutes(c.open);
    c.interval >= 5 &&
    n + c.interval <= minutes(c.close) &&
    result.length < 288;
    n += c.interval
  )
    result.push(fmt(n) + "–" + fmt(n + c.interval));
  return result;
}
export default function Workspace({
  demo,
  auth,
}: {
  demo: boolean;
  auth: Identity;
}) {
  const config = auth.accounts
    ? Object.fromEntries(
        Object.entries(allSettings).filter(
          ([k]) => !["enabled", "hold", "retention"].includes(k),
        ),
      )
    : allSettings;
  const { ask, confirmation } = useQuestion();
  const [data, set] = useState<Staff>(),
    [user, person] = useState<Pick<Person, "id" | "role"> | null>(),
    [tab, go] = useState("Today"),
    [date, day] = useState(""),
    [error, warn] = useState(""),
    [done, say] = useState(""),
    [sheet, open] = useState(""),
    [busy, lock] = useState(false),
    [dish, focus] = useState(1),
    [kind, choose] = useState("walk"),
    [term, search] = useState(""),
    [sort, sortBy] = useState("newest"),
    [status, filter] = useState(""),
    [reconnecting, reconnect] = useState(false),
    [report, results] = useState<Report>(),
    [start, from] = useState(""),
    [end, to] = useState(""),
    [customer, find] = useState(""),
    [times, show] = useState<string[]>([]),
    [qty, quantity] = useState(1);
  const [newDay, alertDay] = useState("");
  const deskOpen = !!data;
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = tabsRef.current;
    if (!strip) return;
    const reveal = () => {
      const button = strip.querySelector<HTMLButtonElement>(
        '[aria-pressed="true"]',
      );
      if (!button) return;
      const edge = strip.getBoundingClientRect(),
        target = button.getBoundingClientRect();
      if (target.left < edge.left + 5 || target.right > edge.right - 5)
        strip.scrollLeft +=
          (target.left + target.right - edge.left - edge.right) / 2;
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(strip);
    return () => observer.disconnect();
  }, [tab, deskOpen]);
  useEffect(() => {
    if (done !== "Order updated") return;
    const timer = setTimeout(() => say(""), 4000);
    return () => clearTimeout(timer);
  }, [done]);
  const stamp = useRef("");
  const lastSeen = useRef<string | null>(null);
  const external = useRef(""),
    version = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++version.current;
    const dashboard = auth.accounts
      ? await api<{
          user: Pick<Person, "id" | "role"> | null;
          desk: Staff;
          stamp: string;
          unchanged?: boolean;
        }>("dashboard", { date: date || undefined, stamp: stamp.current })
      : undefined;
    if (current !== version.current) return;
    if (dashboard?.unchanged) {
      reconnect(false);
      return;
    }
    const profile = dashboard ?? (await api<Profile>("me"));
    if (current !== version.current) return;
    reconnect(false);
    person(profile.user);
    if (!profile.user || profile.user.role === "customer") {
      stamp.current = "";
      open("");
      lastSeen.current = null;
      alertDay("");
      set(undefined);
      return;
    }
    const next =
      dashboard?.desk ?? (await api<Staff>("workspace", date || undefined));
    if (current === version.current) {
      reconnect(false);
      stamp.current = dashboard?.stamp || "";
      const newest = next.upcoming?.reduce(
        (a, b) => (!a || a.latest < b.latest ? b : a),
        undefined as NonNullable<Staff["upcoming"]>[number] | undefined,
      );
      if (
        newest &&
        lastSeen.current !== null &&
        newest.latest > lastSeen.current
      )
        alertDay(newest.day);
      if (
        lastSeen.current === null ||
        (newest && newest.latest > lastSeen.current)
      )
        lastSeen.current = newest?.latest || "";
      set(next);
      from((v) => v || next.menu.today);
      to((v) => v || next.menu.today);
    }
  }, [date, auth.accounts]);
  const loggedOut = user === null;
  useEffect(() => {
    if (auth.accounts && loggedOut) return;
    let stopped = false,
      polling = false,
      failures = 0;
    let timer: number | undefined;
    const update = async () => {
      if (stopped || polling || document.hidden) return;
      window.clearTimeout(timer);
      polling = true;
      const attempt = version.current + 1;
      try {
        await refresh();
        failures = 0;
      } catch {
        if (!stopped && attempt === version.current) {
          failures++;
          reconnect(true);
        }
      } finally {
        polling = false;
        if (!stopped && !document.hidden)
          timer = window.setTimeout(
            update,
            failures
              ? Math.min(30000, 2000 * 2 ** (failures - 1))
              : auth.accounts
                ? 5000
                : 4000,
          );
      }
    };
    void update();
    const stop = auth.accounts ? () => {} : subscribe(update);
    window.addEventListener("focus", update);
    window.addEventListener("online", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      stopped = true;
      stop();
      window.clearTimeout(timer);
      window.removeEventListener("focus", update);
      window.removeEventListener("online", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [refresh, auth.accounts, loggedOut]);
  async function run(fn: () => Promise<unknown>, msg = "Saved") {
    if (busy) return;
    lock(true);
    warn("");
    say("");
    try {
      const result = await fn();
      open("");
      say(typeof result === "string" ? result : msg);
      // A slow dashboard read must not look like a failed write or repeat it.
      try {
        await refresh();
      } catch {
        reconnect(true);
      }
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const exit = () =>
    run(async () => {
      await api("logout");
      set(undefined);
      person(null);
      go("Today");
    }, "");
  const header = (
    <div className="between staff-header">
      <Brand />
      <span>
        {demo ? "Local demo · " : ""}
        {user?.role || "Staff"}
      </span>
      {user && (
        <button className="secondary" onClick={exit}>
          Sign out
        </button>
      )}
    </div>
  );
  if (!user || user.role === "customer" || !data)
    return (
      <main className="desk wrap">
        {header}
        <section className="box stack login">
          <h2>{auth.accounts ? "Admin sign-in" : "Staff sign-in"}</h2>
          {error && <p role="alert">{error}</p>}
          {user === undefined || (user && user.role !== "customer") ? (
            <p role="status">
              {reconnecting ? "Reconnecting to the shop…" : "Checking access…"}
            </p>
          ) : user ? (
            <p>
              Sign out of your customer account to open the staff workspace.
            </p>
          ) : (
            <SignIn
              auth={auth}
              demo={demo}
              staff
              onDone={() => {
                if (auth.accounts) person(undefined);
                else void refresh().catch(() => reconnect(true));
              }}
            />
          )}
        </section>
      </main>
    );
  const m = data.menu,
    c = m.settings,
    owner = user.role === "owner",
    lead = owner || user.role === "manager",
    counter = lead || user.role === "counter",
    kitchen = lead || user.role === "kitchen";
  const tabs = [
    "Today",
    "Kitchen",
    ...(counter && !auth.accounts ? ["Inventory"] : []),
    ...(lead
      ? [
          "Daily menu",
          "Catalog",
          auth.accounts ? "History" : "Exceptions",
          "Reports",
        ]
      : []),
    ...(owner ? ["Settings", "People"] : []),
  ];
  const orders = data.tickets.filter(active),
    issues = data.tickets.filter((t) => !active(t) || t.issue),
    selected = m.foods.find((f) => f.id === dish)!,
    walk = kind === "walk";
  const matches = orders.filter(
    (t) =>
      (!status || status === t.status) &&
      (t.pickup + " " + reference(t.id))
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
  );
  if (tab === "Kitchen" && sort === "newest")
    matches.sort((a, b) =>
      (b.captured || b.created).localeCompare(a.captured || a.created),
    );
  function openKitchen(d: string) {
    day(d);
    go("Kitchen");
    sortBy("newest");
    filter("");
    search("");
    alertDay("");
  }
  function move(f: Food, k: string) {
    open("movement");
    focus(f.id);
    choose(k);
    warn("");
    quantity(1);
    external.current = crypto.randomUUID();
  }
  function edit(f: Food) {
    open("catalog");
    focus(f.id);
    say("");
    warn("");
  }
  function stage(t: Ticket, action: string, extra: object = {}) {
    if (newDay === m.day) alertDay("");
    run(() => api("change", { id: t.id, action, ...extra }), "Order updated");
  }
  async function exception(t: Ticket, action: string) {
    const reason = await ask({
      title: "Order update",
      message: action + " · Enter a reason for " + reference(t.id),
      reason: true,
      action: "Continue",
    });
    if (
      !reason ||
      !(await ask({
        title: "Confirm update",
        message:
          "Confirm " +
          action +
          " for " +
          reference(t.id) +
          "?" +
          (action === "Cancelled"
            ? t.outcome === "unpaid"
              ? t.status === "Confirmed"
                ? " The portions will be available again."
                : " Return portions separately if still usable."
              : " A full refund will be requested."
            : ""),
        action: "Confirm",
      }))
    )
      return;
    stage(t, action, { reason, confirmed: true, lost: action === "Collected" });
  }
  function orderCard(t: Ticket) {
    return (
      <section className="box stack" key={t.id}>
        <div className="between">
          <OrderIdentity ticket={t} />
          <strong className={auth.accounts ? "booking-state" : ""}>
            {t.status || t.outcome}
          </strong>
        </div>
        <div>
          <h3>
            {time(t.start, c)} – {time(t.end, c)}
          </h3>
          <span>
            {Math.max(
              0,
              Math.floor((m.now - Date.parse(t.captured || t.created)) / 60000),
            )}{" "}
            min ago{" "}
            {active(t) &&
              t.status !== "Ready for pickup" &&
              Date.parse(t.start) <= m.now && (
                <b className="due-now"> · Due now</b>
              )}
          </span>
        </div>
        {t.lines.map((l) => (
          <strong key={l.dish}>
            {l.qty} × {l.name}
          </strong>
        ))}
        {t.note && <p>{t.note}</p>}
        {auth.accounts && (
          <small>
            Unpaid · No online payment
            {lead ? " · " + money(t.total, { ...c, currency: t.currency }) : ""}
          </small>
        )}
        {lead && !auth.accounts && (
          <small>
            {money(t.total, { ...c, currency: t.currency })} · {t.outcome}{" "}
            {t.refund ? " · Refund " + t.refund : ""} {t.reason}
          </small>
        )}
        {lead && t.issue && <p role="alert">{t.issue}</p>}
        {kitchen && t.status === "Confirmed" && (
          <button className="primary" onClick={() => stage(t, "Preparing")}>
            Start preparing
          </button>
        )}
        {kitchen && t.status === "Preparing" && (
          <button
            className="primary"
            onClick={() => stage(t, "Ready for pickup")}
          >
            Mark ready
          </button>
        )}
        {counter && t.status === "Ready for pickup" && (
          <form
            className="stack"
            onSubmit={(e) => stage(t, "Collected", { code: getForm(e).code })}
          >
            <label>
              Pickup code
              <input
                name="code"
                inputMode="numeric"
                autoComplete="off"
                required
                maxLength={6}
              />
            </label>
            <button className="primary">Verify & collect</button>
          </form>
        )}
        {lead && (
          <details>
            <summary>Exceptions</summary>
            <div className="stack">
              {active(t) && (
                <>
                  <button onClick={() => exception(t, "Delay")}>
                    Send delay update
                  </button>
                  <button onClick={() => exception(t, "Cancelled")}>
                    {t.outcome === "unpaid"
                      ? "Cancel booking"
                      : "Cancel & refund"}
                  </button>
                  <button onClick={() => exception(t, "Missed")}>
                    Mark missed
                  </button>
                </>
              )}
              {t.status === "Ready for pickup" && (
                <button onClick={() => exception(t, "Collected")}>
                  Lost-code handoff
                </button>
              )}
              {t.status === "Cancelled" && t.state === "committed" && (
                <button onClick={() => exception(t, "Return")}>
                  Return all usable portions
                </button>
              )}
              {!auth.accounts &&
                ["Missed", "Collected"].includes(t.status) &&
                !t.refund && (
                  <button onClick={() => exception(t, "Refund")}>
                    Request full refund
                  </button>
                )}
              <small>
                {t.customer} · {t.id}
              </small>
            </div>
          </details>
        )}
      </section>
    );
  }
  const incomingHere =
    tab === "Kitchen" &&
    newDay === m.day &&
    sort === "newest" &&
    !term &&
    !status &&
    orders.length > 0;
  const feedback = (
    <>
      {error && <p role="alert">{error}</p>}
      {done && (
        <p className="notice" role="status">
          {done}
        </p>
      )}
    </>
  );
  function runReport(download = false) {
    run(async () => {
      const r = await api<Report>(download ? "export" : "reports", {
        start,
        end,
        search: customer,
      });
      results(r);
      if (download) saveCsv(r);
    }, "");
  }
  return (
    <main className="desk wrap stack">
      {confirmation}
      {header}
      {auth.accounts &&
        newDay &&
        !incomingHere &&
        data.upcoming?.some((d) => d.day === newDay) && (
          <div role="status" className="between box incoming">
            <strong>New booking · {calendar(newDay)}</strong>
            <button className="secondary" onClick={() => openKitchen(newDay)}>
              View order
            </button>
          </div>
        )}
      <div className="tabs row" ref={tabsRef}>
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              go(t);
              warn("");
              say("");
              search("");
              filter("");
            }}
          >
            {t}
            {auth.accounts && t === "Kitchen" && orders.length > 0
              ? " · " + orders.length
              : ""}
          </button>
        ))}
      </div>
      <div className="between desk-title">
        <h2>{tab === "Today" && m.day !== m.today ? calendar(m.day) : tab}</h2>
        {!["Settings", "People", "Reports", "Catalog"].includes(tab) && (
          <label>
            Service date
            <input
              type="date"
              value={date || m.day}
              onChange={(e) => {
                day(e.target.value);
                say("");
              }}
            />
          </label>
        )}
      </div>
      {auth.accounts && ["Today", "Kitchen"].includes(tab) && (
        <div className="row multi">
          <small role="status" className={incomingHere ? "live-booking" : ""}>
            {incomingHere
              ? "New booking · Newest first"
              : "Updates every 5 seconds"}
          </small>
          {data.upcoming
            ?.filter((d) => d.day !== m.day)
            .map((d) => (
              <button
                className="secondary"
                key={d.day}
                onClick={() => openKitchen(d.day)}
              >
                {calendar(d.day)} · {d.count} active
              </button>
            ))}
        </div>
      )}
      {reconnecting && (
        <p className="notice" role="status">
          Reconnecting… Orders and stock may be out of date. Retrying
          automatically.
        </p>
      )}
      {!sheet && feedback}
      <fieldset disabled={busy || (!!date && date !== m.day)} className="stack">
        {tab === "Today" && (
          <>
            <div className="row multi">
              {auth.accounts && lead && (
                <button className="primary" onClick={() => go("Daily menu")}>
                  Set online portions
                </button>
              )}
              {counter && !auth.accounts && (
                <button
                  className="primary"
                  disabled={!m.published || m.day !== m.today}
                  onClick={() => move(m.foods[0], "walk")}
                >
                  <Minus size={19} /> Record walk-in sale
                </button>
              )}
              {lead && (
                <button
                  className="secondary"
                  onClick={async () => {
                    const label = m.paused ? "Resume" : "Pause";
                    if (
                      await ask({
                        title: label + " bookings?",
                        message: label + " all new bookings?",
                        action: label + " bookings",
                      })
                    )
                      run(() => api("pause", !m.paused));
                  }}
                >
                  {m.paused ? <Play size={18} /> : <Pause size={18} />}
                  {m.paused ? "Resume bookings" : "Pause bookings"}
                </button>
              )}
            </div>
            {auth.accounts && !m.published && m.day === m.today ? (
              <p className="notice">
                Customers can browse the catalog. To accept bookings, set online
                portions and pickup times in Daily menu, then publish the menu.
              </p>
            ) : (
              m.blocked && <p className="notice">{m.blocked}</p>
            )}
            <section className="stats">
              {[
                ["Orders due", orders.length],
                [
                  "Next pickup",
                  orders.length ? time(orders[0].start, c) : "None",
                ],
                [
                  "Late",
                  orders.filter(
                    (t) =>
                      t.status !== "Ready for pickup" &&
                      Date.parse(t.start) < m.now,
                  ).length,
                ],
                [
                  "Low stock",
                  m.foods.filter((f) => f.left > 0 && f.left <= c.low).length,
                ],
                [
                  "Sold out",
                  m.foods.filter((f) => !f.left && f.cooking).length,
                ],
                ...(lead && !auth.accounts
                  ? [
                      [
                        "Pending payments",
                        issues.filter((t) => t.outcome !== "paid").length,
                      ],
                      [
                        "Refunds pending",
                        issues.filter(
                          (t) => t.refund && t.refund !== "refunded",
                        ).length,
                      ],
                      ["System alerts", data.alerts],
                    ]
                  : []),
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <h3>{value}</h3>
                </div>
              ))}
            </section>
            {auth.accounts && orders.length > 0 && (
              <button className="primary" onClick={() => openKitchen(m.day)}>
                <ClipboardList /> {orders.length} active · Open kitchen queue
              </button>
            )}
            <h3>{auth.accounts ? "Online portions" : "Portions due"}</h3>
            <div className="box">
              {m.foods.map((f) => (
                <div className="between service-line" key={f.id}>
                  <span>
                    {f.name}
                    <small>
                      {auth.accounts
                        ? f.paid +
                          " booked · " +
                          f.left +
                          " left · " +
                          f.pickupFrom +
                          " – " +
                          f.pickupTo +
                          (f.message ? " · " + f.message : "")
                        : (f.message || f.left + " online left") +
                          " · " +
                          f.available +
                          " free in kitchen"}
                    </small>
                  </span>
                  <b>{f.due} due</b>
                  {counter && !auth.accounts && (
                    <button
                      className="secondary"
                      disabled={
                        !m.published || !f.available || m.day !== m.today
                      }
                      onClick={() => move(f, "walk")}
                    >
                      Walk-in
                    </button>
                  )}
                </div>
              ))}
            </div>
            {(!auth.accounts || !orders.length) && (
              <button className="secondary" onClick={() => openKitchen(m.day)}>
                <ClipboardList /> View kitchen queue
              </button>
            )}
          </>
        )}
        {tab === "Kitchen" && (
          <>
            <div className="fields kitchen-filters">
              <input
                aria-label="Find order"
                placeholder="Name or booking reference"
                value={term}
                onChange={(e) => search(e.target.value)}
              />
              <select
                aria-label="Kitchen status"
                value={status}
                onChange={(e) => filter(e.target.value)}
              >
                {["", "Confirmed", "Preparing", "Ready for pickup"].map((v) => (
                  <option value={v} key={v}>
                    {v === "Ready for pickup" ? "Ready" : v || "All active"}
                  </option>
                ))}
              </select>
              <select
                aria-label="Kitchen order"
                value={sort}
                onChange={(e) => sortBy(e.target.value)}
              >
                <option value="newest">Newest first</option>
                <option value="pickup">Pickup time</option>
              </select>
            </div>
            {!orders.length && (
              <p className="box">No orders waiting for pickup.</p>
            )}
            {orders.length > 0 && !matches.length && (
              <p>No matching bookings.</p>
            )}
            {matches.length > 0 && (
              <div className="tickets">{matches.map(orderCard)}</div>
            )}
          </>
        )}
        {(tab === "Exceptions" || tab === "History") && (
          <>
            <p>
              {auth.accounts
                ? "Collected, cancelled and missed bookings"
                : "Payment and refund history · " +
                  data.alerts +
                  " system alerts across all dates"}
            </p>
            {!issues.length && <p>No exceptions or closed orders.</p>}
            <div className="tickets">{issues.map(orderCard)}</div>
          </>
        )}
        {tab === "Inventory" && (
          <>
            <Table
              rows={m.foods.map((f) => ({
                dish: f.name,
                opening: f.opening,
                batches: f.batch,
                walk_ins: f.walk,
                waste: f.waste,
                corrections: f.correction,
                held: f.held,
                paid: f.paid,
                physical: f.physical,
                online_limit: f.online_limit ?? "Shared",
                online_left: f.left,
                free_now: f.available,
              }))}
            />
            {m.foods.map((f) => (
              <div className="box between multi" key={f.id}>
                <b>
                  {f.name} · {f.available} free
                </b>
                <div className="row multi">
                  <button
                    className="secondary"
                    disabled={m.day !== m.today}
                    onClick={() => move(f, "walk")}
                  >
                    Walk-in
                  </button>
                  {lead && (
                    <>
                      <button onClick={() => move(f, "waste")}>Waste</button>
                      <button onClick={() => move(f, "correction")}>
                        Correct
                      </button>
                      <button
                        className="primary"
                        onClick={() => move(f, "batch")}
                      >
                        <Plus size={17} />
                        Batch
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
            {lead && (
              <>
                <h3>Movement history</h3>
                <Table
                  rows={data.moves.map((x) => ({
                    ...x,
                    dish: m.foods.find((f) => f.id === x.dish)?.name || x.dish,
                    ready: time(x.ready, c),
                  }))}
                />
              </>
            )}
          </>
        )}
        {tab === "Daily menu" && (
          <Planner
            key={m.day + String(m.published) + data.published.includes(m.day)}
            data={data}
            run={run}
          />
        )}
        {tab === "Catalog" && (
          <button
            type="button"
            className="primary add-dish"
            onClick={() => {
              warn("");
              say("");
              open("newDish");
            }}
          >
            <Plus size={18} />
            Add dish
          </button>
        )}
        {tab === "Catalog" &&
          m.foods.map((f) => (
            <div key={f.id} className="box catalog-item">
              <img
                src={f.photo}
                alt={f.alt}
                width="80"
                height="70"
                loading="lazy"
                decoding="async"
              />
              <b>
                {f.name}
                <small>
                  {money(f.price, c)}
                  {!f.active ? " · Archived" : ""}
                </small>
              </b>
              <button className="secondary" onClick={() => edit(f)}>
                Edit
              </button>
            </div>
          ))}
        {tab === "People" && (
          <>
            <Table
              rows={data.people.map((p) => ({ email: p.email, role: p.role }))}
            />
            <form
              className="box stack"
              onSubmit={async (e) => {
                const b = getForm(e);
                if (
                  await ask({
                    title: "Change role?",
                    message: "Grant " + b.role + " access to " + b.email + "?",
                    action: "Change role",
                  })
                )
                  run(() => api("role", b));
              }}
            >
              <label>
                Existing account email
                <input name="email" type="email" required />
              </label>
              <label>
                Role
                <select name="role">
                  {["customer", "manager", "counter", "kitchen"].map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              <button className="primary">Change role</button>
            </form>
          </>
        )}
        {tab === "Settings" && (
          <form
            className="box stack"
            onChange={(e) =>
              show(
                preview(
                  convert(
                    c,
                    Object.fromEntries(
                      new FormData(e.currentTarget).entries(),
                    ) as Record<string, string>,
                    config,
                  ),
                ),
              )
            }
            onSubmit={async (e) => {
              const s = convert(c, getForm(e), config);
              if (
                await ask({
                  title: "Save settings?",
                  message:
                    "Update store settings and applicable pickup windows?",
                  action: "Save settings",
                })
              )
                run(() => api("settings", s));
            }}
          >
            <p>
              {m.mode} ·{" "}
              {auth.accounts
                ? "Bookings without payment"
                : demo
                  ? "Simulated payment"
                  : "Stripe Checkout"}
            </p>
            <Fields object={c} fields={config} />
            <details>
              <summary>
                <Clock3 size={16} /> Preview pickup windows
              </summary>
              <p>{(times.length ? times : preview(c)).join(" · ")}</p>
            </details>
            <button className="primary">Save settings</button>
          </form>
        )}
        {tab === "Reports" && auth.accounts && (
          <SalesReport
            today={m.today}
            foods={m.foods}
            owner={owner}
            zone={c.zone}
          />
        )}
        {tab === "Reports" && !auth.accounts && (
          <>
            <div className="box stack">
              <div className="row multi">
                {[1, 7, 30].map((n) => (
                  <button
                    className="secondary"
                    key={n}
                    onClick={() => {
                      to(m.today);
                      from(
                        new Date(Date.parse(m.today) - (n - 1) * 86400000)
                          .toISOString()
                          .slice(0, 10),
                      );
                    }}
                  >
                    {n === 1 ? "Today" : "Last " + n + " days"}
                  </button>
                ))}
              </div>
              <div className="fields">
                <label>
                  From
                  <input
                    type="date"
                    value={start}
                    onChange={(e) => from(e.target.value)}
                  />
                </label>
                <label>
                  Through
                  <input
                    type="date"
                    value={end}
                    onChange={(e) => to(e.target.value)}
                  />
                </label>
                <label>
                  Booking or customer ID
                  <input
                    value={customer}
                    onChange={(e) => find(e.target.value)}
                  />
                </label>
              </div>
              <div className="row multi">
                <button className="primary" onClick={() => runReport()}>
                  Run reports
                </button>
                {owner && (
                  <button className="secondary" onClick={() => runReport(true)}>
                    Export CSV
                  </button>
                )}
              </div>
            </div>
            <small>
              Store time · {c.zone}. Money uses transaction dates and minor
              currency units. Saves use the date saved. Other measures use
              service dates. Completion covers non-cancelled bookings. Late
              readiness covers those marked ready after the window start,
              divided by orders marked ready.
            </small>
            {report &&
              Object.entries(report).map(([section, rows]) => (
                <div className="box stack" key={section}>
                  <h3 className="capitalize">{section}</h3>
                  <Table rows={rows} />
                </div>
              ))}
          </>
        )}
      </fieldset>
      {sheet === "movement" && (
        <Sheet
          title={
            walk
              ? "Record walk-in sale"
              : kind === "batch"
                ? "New batch"
                : kind === "waste"
                  ? "Record waste"
                  : "Stock correction"
          }
          onClose={() => open("")}
        >
          {feedback}
          <form
            className="stack"
            onSubmit={(e) => {
              const values = getForm(e);
              run(
                () =>
                  api("move", {
                    day: m.day,
                    dish,
                    kind,
                    qty,
                    ready: values.ready || undefined,
                    reason: values.reason || "",
                    external: external.current,
                  }),
                "Stock updated",
              );
            }}
          >
            <label>
              Dish
              <select
                value={dish}
                onChange={(e) => focus(Number(e.target.value))}
              >
                {m.foods.map((f) => (
                  <option value={f.id} key={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
            <p>
              {selected.available} free now · {selected.held} held ·{" "}
              {selected.paid} paid
            </p>
            <label>
              Portions{kind === "correction" ? " (+ or −)" : ""}
              <input
                type="number"
                required
                value={qty || ""}
                onChange={(e) => quantity(Number(e.target.value))}
              />
            </label>
            {kind === "batch" && (
              <label>
                Ready at (blank means now)
                <input name="ready" type="time" />
              </label>
            )}
            {!walk && (
              <label>
                Reason
                <input name="reason" required={kind === "correction"} />
              </label>
            )}
            <button className="primary" disabled={busy || !qty}>
              {walk ? "Record sale" : "Save movement"}
            </button>
          </form>
        </Sheet>
      )}
      {(sheet === "catalog" || sheet === "newDish") && (
        <Sheet
          title={sheet === "catalog" ? "Edit dish" : "Add dish"}
          onClose={() => {
            if (!busy) open("");
          }}
        >
          {feedback}
          <DishEditor
            dish={sheet === "catalog" ? selected : undefined}
            menu={m}
            busy={busy}
            run={run}
          />
        </Sheet>
      )}
    </main>
  );
}
