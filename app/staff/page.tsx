import { hosting } from "../../lib/hosting";
import Link from "next/link";
import { headers } from "next/headers";
import { localDemoHost } from "../../lib/demo-preview";
import { accounts, demo } from "../../lib/db";
import Workspace from "./workspace";
import "./staff.css";
export const dynamic = "force-dynamic";
export default async function StaffPage() {
  if (
    hosting.preview ||
    (demo && !localDemoHost((await headers()).get("host")))
  )
    return (
      <main className="wrap">
        <h2>Staff workspace</h2>
        <p>Demo staff access is available on the restaurant computer.</p>
        <Link href="/" className="primary">
          View menu
        </Link>
      </main>
    );
  return (
    <Workspace
      demo={demo}
      auth={{
        accounts,
        google: accounts ? process.env.GOOGLE_CLIENT_ID?.trim() : undefined,
        url: process.env.SUPABASE_URL || "",
        key: process.env.SUPABASE_KEY || "",
      }}
    />
  );
}
