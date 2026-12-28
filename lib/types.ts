export const groups = ["All", "Biryani", "Fried Rice", "Noodles", "Other"];
export type Settings = {
  address: string;
  map: string;
  contact: string;
  instructions: string;
  zone: string;
  currency: string;
  locale: string;
  open: string;
  close: string;
  closures: string;
  interval: number;
  lead: number;
  hold: number;
  cutoff: number;
  max: number;
  orders: number;
  portions: number;
  low: number;
  tax: number;
  inclusive: boolean;
  charge: number;
  cancel: string;
  missed: string;
  cancelBefore: number;
  enabled: boolean;
  retention: number;
};
export type Dish = {
  id: number;
  name: string;
  category: number;
  sort: number;
  active: boolean;
  photo: string;
  crop: number;
  alt: string;
  prep: number;
  description: string;
  ingredients: string;
  dietary: string;
  allergens: string;
  price: number;
};
export type Stock = {
  pickupFrom?: string;
  pickupTo?: string;
  opening: number;
  online_limit: number | null;
  physical: number;
  special: boolean;
  paused: boolean;
  cooking: boolean;
  batch: number;
  walk: number;
  waste: number;
  correction: number;
  held: number;
  paid: number;
  left: number;
  available: number;
  waiting: number;
  due: number;
};
export type Food = Dish &
  Stock & { message: string; next: string; possible: Record<string, number> };
export type Slot = {
  id: string;
  start: string;
  end: string;
  orders: number;
  portions: number;
};
export type Menu = {
  planRevision?: number;
  today: string;
  day: string;
  days: string[];
  published: boolean;
  open: boolean;
  paused: boolean;
  mode: string;
  settings: Settings;
  foods: Food[];
  slots: Slot[];
  now: number;
  blocked: string;
};
export type Line = { dish: number; qty: number; price: number; name: string };
export type Snapshot = {
  address: string;
  map: string;
  instructions: string;
  contact: string;
  cancel: string;
  missed: string;
  cancelBefore: number;
  tax: number;
  charge: number;
  inclusive: boolean;
  subtotal: number;
  total: number;
  zone: string;
  lead: number;
  locale: string;
};
export type Ticket = {
  id: string;
  day: string;
  start: string;
  end: string;
  expires: string;
  state: string;
  outcome: string;
  pickup: string;
  lines: Line[];
  snapshot: Snapshot;
  status: string;
  note: string;
  code: string;
  refund: string;
  reason: string;
  created: string;
  url: string;
  total: number;
  currency: string;
  issue: string;
  ratings: Record<number, number>;
  customer: string;
  email: string;
  captured: string;
};
export type Cart = Record<number, { qty: number; price: number; name: string }>;
export type Person = {
  id: string;
  name: string;
  email: string;
  role: string;
  cart: Cart;
};
export type Profile = {
  user: Person | null;
  favorites: number[];
  orders: Ticket[];
};
export type Staff = {
  menu: Menu;
  tickets: Ticket[];
  people: Person[];
  moves: {
    dish: number;
    kind: string;
    qty: number;
    ready: string;
    reason: string;
  }[];
  upcoming?: { day: string; count: number; latest: string }[];
  alerts: number;
  published: string[];
};
export function money(amount: number, c: { currency: string; locale: string }) {
  const f = new Intl.NumberFormat(c.locale, {
    style: "currency",
    currency: c.currency,
  });
  return f
    .format(amount / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2))
    .replace(/([.,]00)(?=\s|$)/, "");
}
export function time(iso: string, c: { zone: string; locale: string }) {
  return new Intl.DateTimeFormat(c.locale, {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: c.zone,
  })
    .format(new Date(iso))
    .replace(/(am|pm)/i, (m) => m.toUpperCase());
}
export function calendar(day: string) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}
export function totals(subtotal: number, c: Settings) {
  const tax = Math.round(
    (subtotal * c.tax) / (c.inclusive ? 10000 + c.tax : 10000),
  );
  return {
    subtotal,
    tax,
    charge: c.charge,
    total: subtotal + c.charge + (c.inclusive ? 0 : tax),
  };
}
export function portions(n: number, low: number) {
  return n === 0
    ? "Sold out today"
    : n === 1
      ? "1 portion left"
      : n <= low
        ? "Only " + n + " left"
        : n + " portions left";
}
export function entries(cart: Cart) {
  return Object.entries(cart).map(([id, l]) => ({ ...l, dish: +id }));
}
export function slotProblem(m: Menu, slot: Slot, lines: Line[]) {
  const n = lines.reduce((s, l) => s + l.qty, 0);
  if (m.blocked) return m.blocked;
  if (n > m.settings.max) return "Limit of " + m.settings.max + " portions";
  if (slot.orders < 1 || slot.portions < Math.max(n, 1)) return "Full";
  if (
    !lines.length &&
    !m.foods.some((f) => !f.message && f.possible[slot.id] > 0)
  )
    return "Unavailable";
  for (const l of lines) {
    const d = m.foods.find((d) => d.id === l.dish);
    if (!d || d.message) return d?.message || "Not cooking today";
    if ((d.possible[slot.id] ?? 0) < l.qty)
      return m.mode === "hosted"
        ? "Outside the available pickup times for " + d.name
        : "Too early for " + d.name;
  }
  return "";
}
export function review(m: Menu, lines: Line[], slot: string, pickup: string) {
  const s = m.slots.find((s) => s.id === slot);
  return JSON.stringify([
    m.day,
    lines
      .slice()
      .sort((a, b) => a.dish - b.dish)
      .map(({ dish, qty, name, price }) => [dish, qty, name, price]),
    slot,
    s?.start,
    s?.end,
    pickup,
    Object.entries(m.settings).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}
export function active(t: Ticket) {
  return ["Confirmed", "Preparing", "Ready for pickup"].includes(t.status);
}
export function reference(id: string) {
  return "SB-" + id.slice(0, 8).toUpperCase();
}
