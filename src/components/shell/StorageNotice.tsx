/**
 * "Storage is temporary" notice, under the header on every page (root layout). Shown only on Vercel without Turso,
 * where the database is a file in the instance's /tmp and is lost when the instance stops (src/lib/db storageMode()
 * "temporary"). Nothing renders locally or with Turso. Server component: it reads the server environment (names only;
 * it never prints a value). A page prerendered at build time reads the build's environment, which on Vercel is the
 * deployment's own (environment variable changes apply after a redeploy).
 */
import { AlertTriangle } from "lucide-react";
import { storageIsTemporary } from "@/lib/hosting";
import s from "./StorageNotice.module.css";

type Env = Record<string, string | undefined>;

/** The server environment; empty where there is none (a browser bundle of the layout in the UI test harness). */
function serverEnv(): Env {
  return typeof process === "undefined" || !process.env ? {} : process.env;
}

export function StorageNotice({ env }: { env?: Env } = {}) {
  if (!storageIsTemporary(env ?? serverEnv())) return null;
  return (
    <div className={s.notice} role="note" aria-label="Storage notice" data-storage-notice="temporary">
      <AlertTriangle size={16} aria-hidden className={s.icon} />
      <p className={s.text}>
        <strong>Storage is temporary</strong> — data on this deployment is lost when the server restarts. Set <code>TURSO_DATABASE_URL</code> and{" "}
        <code>TURSO_AUTH_TOKEN</code>.
      </p>
    </div>
  );
}
