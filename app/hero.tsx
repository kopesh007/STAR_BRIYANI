"use client";
import { shopName } from "../lib/brand";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Clock3,
  MapPin,
  ShoppingBag,
  UserRound,
  UtensilsCrossed,
} from "lucide-react";
import { Brand, Star } from "./ui";
import {
  type Menu,
  type Food,
  calendar,
  time,
  portions,
  money,
} from "../lib/types";
const colors = [
  "#fbe8cf",
  "#ffebbe",
  "#ffedce",
  "#e4edcf",
  "#ffdcca",
  "#fce0c6",
];
const accents = [
  "#f52c12",
  "#ba3612",
  "#c34a07",
  "#276347",
  "#c42b19",
  "#9c262e",
];
function Burst() {
  const points = Array.from({ length: 32 }, (_, i) => {
    const a = (i * Math.PI) / 16,
      r = i % 2 ? 47 : 57;
    return [60 + r * Math.cos(a), 60 + r * Math.sin(a)].join(",");
  });
  return (
    <div className="burst">
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <polygon
          strokeWidth="4"
          strokeLinejoin="round"
          stroke="currentColor"
          fill="currentColor"
          points={points.join(" ")}
        />
      </svg>
      <div>
        <Star size={20} />
        Signature
        <br />
        Dish
      </div>
    </div>
  );
}
export function Hero({
  menuPreview,
  m,
  count,
  user,
  show,
  detail,
  stale,
  track,
}: {
  menuPreview: boolean;
  m: Menu;
  count: number;
  user: string;
  show: (s: string) => void;
  detail: (d: Food) => void;
  stale: boolean;
  track: () => void;
}) {
  const [index, set] = useState(0),
    [dir, turn] = useState(1);
  const c = m.settings,
    foods = m.foods,
    d = foods[index] || foods[0],
    brand = d?.id === 1,
    idx = ((d?.id || 1) - 1) % colors.length;
  const [failed, setFailed] = useState(0);
  const timer = useRef(0),
    target = useRef(0);
  const [leaving, exit] = useState(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  function go(i: number) {
    turn(i);
    target.current =
      ((leaving ? target.current : foods.indexOf(d)) + i + foods.length) %
      foods.length;
    clearTimeout(timer.current);
    const settle = () => {
      set(target.current);
      exit(false);
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) settle();
    else {
      exit(true);
      timer.current = window.setTimeout(settle, 170);
    }
  }
  const browsing = m.mode === "hosted" && !m.published;
  const name =
    brand || d?.category === 1
      ? "biryani"
      : d?.category === 3
        ? "noodles"
        : d?.category === 2
          ? "fried rice"
          : browsing
            ? "menu"
            : "pickup";
  const status = stale
    ? "Checking availability"
    : browsing
      ? "Booking closed"
      : d?.message || m.blocked;
  const today = m.day === m.today,
    menu = browsing
      ? "Our menu"
      : today
        ? "Today’s menu"
        : calendar(m.day) + " menu";
  return (
    <div
      className="poster"
      style={
        { "--sky": colors[idx], "--accent": accents[idx] } as CSSProperties
      }
    >
      <svg
        className="swirl"
        aria-hidden="true"
        viewBox="0 0 1440 660"
        preserveAspectRatio="none"
      >
        <path
          d="M-120 442C132 341 35 777 369 625C606 516 439 118 773 150S1101 545 1370 416S1465 47 1254 -28"
          fill="none"
          stroke="currentColor"
          strokeWidth="53"
        />
      </svg>
      <header className="wrap row">
        <Brand />
        <nav className="row">
          <a href="#menu">{menu}</a>
          {!menuPreview && (
            <button onClick={user === "track" ? track : () => show("orders")}>
              {user === "track" ? "Track pickup" : "My orders"}
            </button>
          )}
        </nav>
        <div className="row actions">
          {!menuPreview && (
            <button
              className="account"
              aria-label={user ? "Account" : "Sign in"}
              onClick={() => show("account")}
            >
              <UserRound size={19} />
              <span>{user ? "Account" : "Sign in"}</span>
            </button>
          )}
          <button
            className="cart"
            onClick={() => show("cart")}
            aria-label={"Cart, " + count + " portions"}
          >
            <ShoppingBag size={19} />
            <span>Cart</span>
            <b>{count}</b>
          </button>
        </div>
      </header>
      {user === "track" && (
        <button className="mobile-track" onClick={track}>
          Track pickup →
        </button>
      )}
      <section
        className={
          "hero wrap " +
          (dir === 1 ? "forward" : "reverse") +
          (leaving ? " leaving" : "")
        }
      >
        <div className="pitch">
          <button className="location" onClick={() => show("location")}>
            <span
              className={"dot " + (!m.open || m.paused || stale ? "off" : "")}
            />
            {m.mode === "hosted"
              ? "Online menu"
              : menuPreview
                ? m.mode === "sample"
                  ? "Sample menu"
                  : "Browse only"
                : stale
                  ? "Checking hours"
                  : m.paused
                    ? "Bookings paused"
                    : m.open
                      ? "Open for pickup"
                      : today
                        ? "Closed now"
                        : "Scheduled pickup"}
            <i />
            <MapPin size={16} />
            {menuPreview
              ? "Pickup details"
              : m.mode === "demo"
                ? "Demo store"
                : "Store details"}
            <ChevronDown size={15} />
          </button>
          <h1 key={idx}>
            {browsing ? "Try our" : menuPreview ? "Pick your" : "Book your"}
            <br />
            <em className={name.length > 7 ? "smaller" : ""}>
              {name}.
              <svg aria-hidden="true" viewBox="0 0 80 76">
                <path
                  d="M10 33 Q13 19 18 7M30 43Q46 23 57 18M39 61Q53 55 71 57"
                  stroke="currentColor"
                  strokeWidth="8"
                  fill="none"
                  strokeLinecap="round"
                />
              </svg>
            </em>
          </h1>
          <p className="support">
            {browsing
              ? "Browse our dishes. Booking opens when the kitchen posts pickup times."
              : m.mode === "hosted"
                ? "Choose your dishes and pickup time. No online payment needed."
                : menuPreview
                  ? `Explore today’s dishes and pickup times at ${shopName}.`
                  : `Pick a time, pay online and collect at ${shopName}.`}
          </p>
        </div>
        <div className="art">
          <Star className="spark a" size={43} />
          <Star className="spark b" size={19} />
          <Star className="spark c" size={33} />
          <Star className="spark d" size={17} />
          {d && failed !== d.id ? (
            <button
              className="plate"
              key={d.id}
              onClick={() => detail(d)}
              aria-label={"View " + d.name}
            >
              <img
                src={d.photo}
                alt={d.alt}
                srcSet={
                  d.photo === "/food/1.webp"
                    ? "/food/1-small.webp 640w, /food/1.webp 1280w"
                    : undefined
                }
                sizes="(max-width:730px) 82vw, 44vw"
                width="1280"
                height="1024"
                fetchPriority="high"
                onError={() => setFailed(d.id)}
              />
            </button>
          ) : (
            <div className="plate placeholder">
              <UtensilsCrossed size={90} />
            </div>
          )}
          {brand && <Burst />}
          {d && (
            <div className="dish-nav row">
              <button
                className="circle"
                onClick={() => go(-1)}
                aria-label="Previous dish"
                disabled={foods.length < 2}
              >
                <ArrowLeft size={19} />
              </button>
              <button
                className="dish-title"
                aria-live="polite"
                onClick={() => detail(d)}
              >
                {d.name} <span>{money(d.price, c)}</span>
              </button>
              <button
                className="circle"
                onClick={() => go(1)}
                aria-label="Next dish"
                disabled={foods.length < 2}
              >
                <ArrowRight size={19} />
              </button>
            </div>
          )}
        </div>
        <div className="hero-foot">
          <div className="live row" aria-live="polite">
            {status ? (
              <strong>{status}</strong>
            ) : (
              d && (
                <>
                  <strong>
                    <span className="dot" />
                    {portions(d.left, c.low)}
                  </strong>
                  <i />
                  <button
                    className="row"
                    aria-label="See pickup windows"
                    onClick={() => show("slots")}
                  >
                    <Clock3 size={17} />{" "}
                    {today ? "Next pickup" : calendar(m.day)}{" "}
                    <b>{time(d.next, c)}</b>
                  </button>
                </>
              )
            )}
          </div>
          <div className="row hero-links">
            <a href="#menu" className="menu-link">
              See {browsing ? "our" : today ? "today’s" : "the"} menu{" "}
              <span>
                <ArrowDown size={21} strokeWidth={2.5} />
              </span>
            </a>
            {!browsing && (
              <button onClick={() => show("slots")}>
                <Clock3 size={17} />
                Pickup times
              </button>
            )}
          </div>
        </div>
      </section>
      <svg className="wave" aria-hidden="true" width="100%" height="45">
        <defs>
          <pattern
            id="edge"
            width="148"
            height="45"
            patternUnits="userSpaceOnUse"
          >
            <path fill="var(--accent)" d="M0 0H148V31 Q111 58 74 31T0 31Z" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#edge)" />
      </svg>
    </div>
  );
}
