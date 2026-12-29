import { shopName } from "./brand";
import type { Settings } from "./types";
export function initialSettings(demo: boolean) {
  const settings: Settings = {
    address: demo ? `${shopName}, Demo Street, Chennai` : "",
    map: demo ? "https://maps.google.com/?q=Chennai" : "",
    contact: demo ? "counter@example.test" : "",
    instructions: demo ? "Show your pickup code at the counter." : "",
    zone: "Asia/Kolkata",
    currency: "INR",
    locale: "en-IN",
    open: "00:00",
    close: "24:00",
    closures: "",
    interval: 15,
    lead: 20,
    hold: 5,
    cutoff: 0,
    max: 10,
    orders: 8,
    portions: 24,
    low: 5,
    tax: 0,
    inclusive: true,
    charge: 0,
    cancel: demo
      ? "Cancel before preparation and at least 30 minutes before pickup for a full refund."
      : "",
    missed: demo ? "Missed pickups are not automatically refunded." : "",
    cancelBefore: 30,
    enabled: demo,
    retention: 30,
  };
  return settings;
}
export function initialDishes(demo: boolean) {
  const names = [
    "Chicken Biryani",
    "Chicken Fried Rice",
    "Egg Fried Rice",
    "Veg Fried Rice",
    "Chicken Noodles",
    "Seashell Noodles",
  ];
  return names.map((name, i) => ({
    id: i + 1,
    name,
    category: [1, 2, 2, 2, 3, 3][i],
    sort: i + 1,
    active: true,
    price: demo ? [22000, 18000, 15000, 13000, 18000, 16000][i] : 0,
    prep: 20,
    photo: "/food/" + (i + 1) + ".webp",
    alt: name,
    crop: 50,
    description: "",
    ingredients: "",
    dietary: "",
    allergens: "",
  }));
}
export const sampleStock = [24, 16, 12, 9, 14, 5];
