import { shopName } from "../lib/brand";
export default function manifest() {
  return {
    name: shopName,
    short_name: shopName,
    start_url: "/",
    display: "standalone",
    background_color: "#fff9f2",
    theme_color: "#fa210d",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
