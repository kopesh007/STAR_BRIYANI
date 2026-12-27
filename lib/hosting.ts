// Hosted browsing has no identity or payment privileges. Keep real stores fail-closed.
export function hostedConfig(env: Record<string, string | undefined>) {
  const mode = env.STAR_MODE?.trim();
  const database = env.MONGODB_DB?.trim() || "";
  // This production-only opt-in keeps real identities out of demo and branch deployments.
  if (
    (env.VERCEL_ENV === "production" || (!env.VERCEL && mode === "hosted")) &&
    mode !== "live" &&
    database !== "star_biryani_live" &&
    env.STAR_AUTH_KEY?.trim()
  ) {
    return { preview: false, database: "star_biryani_hosted", mode: "hosted" };
  }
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
  // Match the HTTPS origin against the request host routed by Vercel.
  return !!host && /^[a-z0-9.-]+$/i.test(host) && origin === "https://" + host;
}
