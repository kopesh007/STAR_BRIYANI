export default function manifest() {
  return {
    name: "Star Biryani",
    short_name: "Star Biryani",
    start_url: "/",
    display: "standalone",
    background_color: "#fff9f2",
    theme_color: "#fa210d",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
