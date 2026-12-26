import { headers } from "next/headers";
import { localDemoHost } from "../lib/demo-preview";
import Storefront from "./storefront";
import { tx, demo, mode } from "../lib/db";
import { readMenu } from "../lib/menu";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ cards?: string }>;
}) {
  const style = (await searchParams).cards;
  if (
    !process.env.MONGODB_URI ||
    (!demo && !["staging", "live"].includes(mode))
  )
    return (
      <main className="wrap">
        <h2>Star Biryani</h2>
        <p>Online booking is disabled. Please check with the restaurant.</p>
      </main>
    );
  const menu = await tx(async () => {
    const m = await readMenu();
    if (
      m.published &&
      !m.foods.some((f) => !f.message) &&
      m.foods.some((f) => f.message === "No pickup times left") &&
      m.days[1]
    ) {
      const next = await readMenu(m.days[1]);
      if (next.foods.some((f) => !f.message)) return next;
    }
    return m;
  }, false);
  return (
    <Storefront
      initial={menu}
      glassCards={
        style === "glass" ||
        (style !== "classic" && process.env.PRODUCT_CARDS !== "classic")
      }
      menuPreview={demo && !localDemoHost((await headers()).get("host"))}
      auth={{
        url: process.env.SUPABASE_URL || "",
        key: process.env.SUPABASE_KEY || "",
      }}
    />
  );
}
