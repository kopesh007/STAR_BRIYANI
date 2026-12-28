export type Period = "Day" | "Week" | "Month" | "Custom";
export type DishSales = {
  dish: number;
  sold: number;
  pending: number;
  cancelled: number;
  missed: number;
};

// Work with the store's calendar date. A device in another time zone must see the same week.
export function salesRange(
  period: Period,
  date: string,
  through = date,
  shift = 0,
) {
  const start = new Date(date + "T00:00:00Z");
  if (period === "Week")
    start.setUTCDate(
      start.getUTCDate() - ((start.getUTCDay() + 6) % 7) + shift * 7,
    );
  else if (period === "Month")
    start.setUTCMonth(start.getUTCMonth() + shift, 1);
  else start.setUTCDate(start.getUTCDate() + shift);
  const end = new Date(start);
  if (period === "Week") end.setUTCDate(end.getUTCDate() + 6);
  if (period === "Month") end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { start: iso(start), end: period === "Custom" ? through : iso(end) };
}
