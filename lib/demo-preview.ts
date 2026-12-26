// Shared by the Next dev server and the demo routes. Accept one exact hostname.
export function menuTunnelHost() {
  const host = process.env.STAR_MENU_PREVIEW_HOST || "";
  return process.env.STAR_MODE === "demo" &&
    process.env.STAR_LOCAL === "loopback" &&
    process.env.NODE_ENV === "development" &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ngrok-free\.dev$/.test(host)
    ? host
    : "";
}

export function localDemoHost(host: string | null) {
  return host === "127.0.0.1:3100" || host === "localhost:3100";
}

export function demoAccess(host: string | null, origin: string | null) {
  if (localDemoHost(host) && origin === "http://" + host) return "local";
  if (host && host === menuTunnelHost() && origin === "https://" + host)
    return "menu";
  return "deny";
}
