"use client";
import {
  useState,
  useRef,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
} from "lucide-react";
import {
  groups,
  money,
  slotProblem,
  time,
  type Line,
  type Menu,
  type Food,
  type Slot,
} from "../lib/types";
import { Star } from "./ui";

type PickerProps = {
  m: Menu;
  lines: Line[];
  selected: string;
  select: (id: string) => void;
};
export function PickupPicker({ m, lines, selected, select }: PickerProps) {
  const [view, change] = useState("");
  const clock = new Intl.DateTimeFormat(m.settings.locale, {
    timeZone: m.settings.zone,
    hour: "numeric",
    hour12: true,
  });
  const label = (s: Slot) =>
    time(s.start, m.settings) + " – " + time(s.end, m.settings);
  const groups: { key: string; name: string; items: Slot[] }[] = [];
  const first = m.slots.find((s) => !slotProblem(m, s, lines));
  for (const slot of m.slots) {
    if (m.mode === "hosted" && slotProblem(m, slot, lines)) continue;
    const hour = clock.format(Date.parse(slot.start)).toUpperCase();
    const last = groups.at(-1);
    if (last && last.name === hour && last.items.length < 6)
      last.items.push(slot);
    else
      groups.push({
        key: hour + "-" + groups.filter((g) => g.name === hour).length,
        name: hour,
        items: [slot],
      });
  }
  if (!first) return null;
  const find = (id: string) =>
    groups.find((g) => g.items.some((s) => s.id === id))!;
  const current =
    groups.find((g) => g.key === view) || find(selected) || find(first.id);
  const index = groups.indexOf(current);
  const selectedSlot =
    current.items.find((s) => s.id === selected) ||
    find(selected)?.items.find((s) => s.id === selected);
  return (
    <section className="time-picker stack" aria-label="Pickup windows">
      <button
        className="earliest between"
        aria-pressed={selected === first.id}
        onClick={() => {
          change(find(first.id).key);
          select(first.id);
        }}
      >
        <Clock3 />
        <span>
          <small>Earliest pickup</small>
          <strong>{label(first)}</strong>
        </span>
        {selected === first.id ? <Check /> : <ArrowRight />}
      </button>
      <div className="hour-switch row">
        <button
          className="circle"
          aria-label="Previous pickup hour"
          disabled={!index}
          onClick={() => change(groups[index - 1].key)}
        >
          <ChevronLeft size={18} />
        </button>
        <select
          aria-label="Jump to pickup hour"
          value={current.key}
          onChange={(e) => change(e.target.value)}
        >
          {groups.map((g) => (
            <option key={g.key} value={g.key}>
              {groups.some((s) => s !== g && s.name === g.name)
                ? time(g.items[0].start, m.settings)
                : g.name}
              {g.items.every((s) => slotProblem(m, s, lines))
                ? " · Unavailable"
                : ""}
            </option>
          ))}
        </select>
        <button
          className="circle"
          aria-label="Next pickup hour"
          disabled={index === groups.length - 1}
          onClick={() => change(groups[index + 1].key)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="slot-list" key={current.key}>
        {current.items.map((s) => {
          const why = slotProblem(m, s, lines);
          return (
            <button
              className="secondary"
              key={s.id}
              disabled={!!why}
              aria-pressed={s.id === selected}
              onClick={() => select(s.id)}
            >
              {label(s)}
              {why && <small>{why}</small>}
            </button>
          );
        })}
      </div>
      {selectedSlot && (
        <strong aria-live="polite">Selected · {label(selectedSlot)}</strong>
      )}
    </section>
  );
}

const narrow = "(max-width: 730px)";
function subscribeWidth(listener: () => void) {
  const media = matchMedia(narrow);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
type GalleryProps = {
  foods: Food[];
  m: Menu;
  step: (f: Food) => ReactNode;
  availability: (f: Food) => ReactNode;
  saveButton: (f: Food) => ReactNode;
  detail: (f: Food) => void;
  children: ReactNode;
};
export function Gallery(props: GalleryProps) {
  const phone = useSyncExternalStore(
    subscribeWidth,
    () => matchMedia(narrow).matches,
    () => false,
  );
  if (!phone) return <div className="cards">{props.children}</div>;
  return props.foods.length ? <Drum {...props} /> : null;
}

function Drum({
  foods,
  m,
  step,
  availability,
  saveButton,
  detail,
}: GalleryProps) {
  // A short menu needs a second copy to fill both sides of the cylinder.
  const ring =
    foods.length === 2 || foods.length === 3 ? [...foods, ...foods] : foods;
  const count = ring.length;
  const [selected, select] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const position = useRef(0),
    goal = useRef(0),
    frame = useRef(0);
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    start: number;
    last: number;
    time: number;
    velocity: number;
    span: number;
  } | null>(null);
  const suppress = useRef(false);
  const wrap = (n: number) => ((n % count) + count) % count;
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  function renderAt(point: number) {
    position.current = point;
    if (!track.current) return;
    for (const [i, face] of Array.from(track.current.children).entries()) {
      const d = wrap(i - point + count / 2) - count / 2;
      const a = Math.abs(d);
      const el = face as HTMLElement;
      el.style.visibility = a < 1.65 ? "visible" : "hidden";
      el.style.transform =
        "translateZ(calc(-1 * var(--radius))) rotateY(" +
        42 * d +
        "deg) translateZ(var(--radius))";
      el.style.opacity = String(Math.min(1, Math.max(0, (1.65 - a) * 2.3)));
      el.style.setProperty("--shade", String(Math.min(0.15, a * 0.13)));
    }
  }
  useLayoutEffect(() => {
    renderAt(0);
    return () => cancelAnimationFrame(frame.current);
    // The parent keys the gallery by date, filter, and dish IDs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function settle(target: number) {
    cancelAnimationFrame(frame.current);
    goal.current = target;
    const from = position.current;
    const start = performance.now();
    const duration = reduced()
      ? 0
      : Math.min(470, 220 + Math.abs(target - from) * 210);
    function tick(now: number) {
      const t = duration
        ? Math.min(1, Math.max(0, (now - start) / duration))
        : 1;
      if (t < 1) {
        renderAt(from + (target - from) * (1 - (1 - t) ** 3.4));
        frame.current = requestAnimationFrame(tick);
      } else {
        frame.current = 0;
        renderAt(target);
        select(wrap(target));
      }
    }
    tick(start);
  }
  function move(by: number) {
    if (count > 1 && !drag.current) settle(goal.current + by);
  }
  const index = selected % foods.length;
  return (
    <section
      className="drum"
      aria-label="Dish cards"
      aria-roledescription="carousel"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          if ((e.target as HTMLElement).closest("article"))
            e.currentTarget
              .querySelector<HTMLButtonElement>('[aria-label="Next card"]')
              ?.focus({ preventScroll: true });
          move(e.key === "ArrowRight" ? 1 : -1);
        }
      }}
    >
      <div
        className="drum-stage"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          suppress.current = false;
          if (
            count === 1 ||
            (e.target as HTMLElement).closest(".save,.step,.add")
          )
            return;
          drag.current = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            start: position.current,
            last: e.clientX,
            time: e.timeStamp,
            velocity: 0,
            span: track.current!.offsetWidth,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.id) return;
          const dx = e.clientX - d.x,
            dy = e.clientY - d.y;
          if (!suppress.current) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) < 7) return;
            if (Math.abs(dx) < Math.abs(dy)) {
              drag.current = null;
              return;
            }
            d.start = position.current;
            cancelAnimationFrame(frame.current);
            frame.current = 0;
            suppress.current = true;
            e.currentTarget.setPointerCapture(d.id);
          }
          const dt = e.timeStamp - d.time;
          if (dt > 0)
            d.velocity = 0.35 * d.velocity + (0.65 * (d.last - e.clientX)) / dt;
          d.last = e.clientX;
          d.time = e.timeStamp;
          if (!reduced()) renderAt(d.start - dx / d.span);
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          if (!d || e.pointerId !== d.id) return;
          drag.current = null;
          if (!suppress.current) return;
          const distance = (d.x - e.clientX) / d.span;
          const flick =
            e.timeStamp - d.time < 85
              ? Math.max(-0.38, Math.min(0.38, (d.velocity * 110) / d.span))
              : 0;
          const projected = distance + flick;
          const amount =
            Math.abs(projected) > 0.22
              ? Math.sign(projected) *
                Math.max(1, Math.round(Math.abs(projected)))
              : 0;
          settle(Math.round(d.start) + amount);
        }}
        onPointerCancel={() => {
          drag.current = null;
          if (suppress.current) settle(Math.round(position.current));
        }}
        onClickCapture={(e) => {
          if ((e.detail && suppress.current) || frame.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onClick={(e) => {
          if (e.target !== e.currentTarget || count < 2) return;
          const r = track.current!.getBoundingClientRect();
          if (e.clientX < r.left || e.clientX > r.right)
            move(e.clientX < r.left ? -1 : 1);
        }}
      >
        <div className="drum-track" ref={track}>
          {ring.map((f, i) => (
            <article
              key={i}
              className={"drum-face card tint" + (((f.id - 1) % 6) + 1)}
              inert={i !== selected}
              aria-label={f.name}
            >
              <div className="drum-top between">
                <span>
                  <Star size={15} />
                  {f.special
                    ? "Special today"
                    : f.id === 1
                      ? "Signature"
                      : groups[f.category]}
                </span>
                {saveButton(f)}
              </div>
              <button
                className="dish-open"
                aria-label={"Details for " + f.name}
                onClick={() => detail(f)}
              >
                <img
                  draggable={false}
                  src={
                    f.photo === "/food/1.webp" ? "/food/1-small.webp" : f.photo
                  }
                  alt={f.alt}
                />
                <span className="dish-name">{f.name}</span>
                <span className="dish-more">
                  View details <ArrowRight size={15} />
                </span>
              </button>
              <div className="drum-order between">
                <div>
                  <b>{money(f.price, m.settings)}</b>
                  {availability(f)}
                </div>
                {step(f)}
              </div>
            </article>
          ))}
        </div>
      </div>
      {count > 1 && (
        <div className="drum-nav row">
          <button
            className="circle"
            aria-label="Previous card"
            onClick={() => move(-1)}
          >
            <ArrowLeft size={19} />
          </button>
          <span aria-live="polite" aria-atomic="true" className="sr-only">
            {foods[index].name}, {index + 1} of {foods.length}
          </span>
          <div className="drum-dots row" aria-hidden>
            {foods.length > 10 ? (
              <small>
                {index + 1} / {foods.length}
              </small>
            ) : (
              foods.map((f, i) => (
                <span key={f.id} className={i === index ? "current" : ""} />
              ))
            )}
          </div>
          <button
            className="circle"
            aria-label="Next card"
            onClick={() => move(1)}
          >
            <ArrowRight size={19} />
          </button>
        </div>
      )}
    </section>
  );
}
