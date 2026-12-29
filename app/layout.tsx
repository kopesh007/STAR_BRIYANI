import { shopName } from "../lib/brand";
import type { Metadata, Viewport } from "next";
import { GlassLight } from "./glass";
import "./style.css";
import "./mobile.css";
import "./experience.css";
import "./glass.css";
import "./product-glass.css";
export const metadata: Metadata = {
  title: `${shopName} · Counter pickup`,
  description: `Check remaining portions, book a pickup and collect at ${shopName}.`,
};
export const viewport: Viewport = {
  themeColor: "#fcead3",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>
        {children}
        <GlassLight />
      </body>
    </html>
  );
}
