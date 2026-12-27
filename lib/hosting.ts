// Hosted browsing has no identity or payment privileges. Keep real stores fail-closed.
export function hostedConfig(env: Record<string, string | undefined>) {
  const mode = env.STAR_MODE?.trim();
  const database = env.MONGODB_DB?.trim() || "";
  const preview =
    env.VERCEL === "1" &&
    mode !== "live" &&
    database !== "star_biryani_live" &&
    (!mode ||
      mode === "demo" ||
      (mode === "staging" &&
        (!env.APP_URL?.trim() || database === "star_biryani_demo")));
  return {
    preview,
    database,
    mode:
      preview && database === "star_biryani_demo" ? "demo" : mode || "disabled",
  };
}
export const hosting = hostedConfig(process.env);
export function previewOrigin(host: string | null, origin: string | null) {
  // The host is used only for public, read-only menu requests through Vercel.
  return !!host && /^[a-z0-9.-]+$/i.test(host) && origin === "https://" + host;
}
