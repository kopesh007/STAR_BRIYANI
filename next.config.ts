import type { NextConfig } from "next";
import { menuTunnelHost } from "./lib/demo-preview";
const previewHost = menuTunnelHost();
const config: NextConfig = {
  allowedDevOrigins: previewHost ? [previewHost] : [],
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: ["mongodb", "stripe", "sharp"],
  experimental: { cpus: 3 },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};
export default config;
