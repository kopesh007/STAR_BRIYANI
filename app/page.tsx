import { shopName } from "../lib/brand";
import { headers } from "next/headers";
import { localDemoHost } from "../lib/demo-preview";
import Storefront from "./storefront";
import { accounts, demo, mode } from "../lib/db";
import { publicMenu } from "../lib/public-menu";
import { hosting } from "../lib/hosting";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ cards?: string }>;
}) {
  const style = (await searchParams).cards;
  if (
    !hosting.preview &&
    (!process.env.MONGODB_URI ||
      (!accounts && !demo && !["staging", "live"].includes(mode)) ||
      hosting.database !== "star_biryani_" + mode)
  )
    return (
      <main className="wrap">
        <h2>{shopName}</h2>
        <p>Online booking is disabled. Please check with the restaurant.</p>
      </main>
    );
  const menu = await (async () => {
    const m = await publicMenu();
    if (
      m.published &&
      !m.foods.some((f) => !f.message) &&
      m.foods.some((f) => f.message === "No pickup times left") &&
      m.days[1]
    ) {
      const next = await publicMenu(m.days[1]);
      if (next.foods.some((f) => !f.message)) return next;
    }
    return m;
  })();
  return (
    <Storefront
      initial={menu}
      glassCards={
        style === "glass" ||
        (style !== "classic" && process.env.PRODUCT_CARDS !== "classic")
      }
      menuPreview={
        hosting.preview ||
        (demo && !localDemoHost((await headers()).get("host")))
      }
      auth={{
        accounts,
        google: accounts ? process.env.GOOGLE_CLIENT_ID?.trim() : undefined,
        url: process.env.SUPABASE_URL || "",
        key: process.env.SUPABASE_KEY || "",
      }}
    />
  );
}
