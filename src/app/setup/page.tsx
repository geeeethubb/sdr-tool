import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/brand/Logo";
import { authMode } from "@/lib/auth/env";
import s from "../login/auth.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Setup needed · SDR Workbench" };

/** Environment variables to set on Vercel. Names only: this page is public and never shows (or reads out) a value. */
const REQUIRED: { names: string[]; text: string }[] = [
  { names: ["SDR_PASSWORD"], text: "The shared sign-in password for the team. Changing it signs everyone out." },
  {
    names: ["SDR_SESSION_SECRET"],
    text: "Recommended: a long random value (32 or more random bytes) that signs the sign-in cookie. Changing it signs everyone out.",
  },
  {
    names: ["TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"],
    text: "The Turso database. Without them the data lives in temporary storage and is lost when the server restarts.",
  },
  { names: ["CRON_SECRET"], text: "Lets Vercel Cron resume interrupted research runs (16 or more characters)." },
];
const OPTIONAL: { names: string[]; text: string }[] = [
  { names: ["ANTHROPIC_API_KEY"], text: "Live research with Claude. Without it, the workbench uses saved research only." },
  { names: ["APOLLO_API_KEY"], text: "Contact lookup with Apollo." },
];

function VarList({ items }: { items: { names: string[]; text: string }[] }) {
  return (
    <ul className={s.vars}>
      {items.map((v) => (
        <li key={v.names.join("+")}>
          <span className={s.varName}>
            {v.names.map((n, i) => (
              <span key={n}>
                {i > 0 ? "and " : null}
                <code>{n}</code>
              </span>
            ))}
          </span>
          <p className={s.varText}>{v.text}</p>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Setup needed" (DESIGN.md §3): on Vercel without SDR_PASSWORD every page lands here and every API answers 503
 * `setup_required` (fail closed). With a password configured there is nothing to set up: go to sign-in.
 */
export default function SetupPage() {
  const mode = authMode();
  if (mode === "password") redirect("/login");
  const locked = mode === "setup_required";
  return (
    <main className={s.page}>
      <section className={`${s.card} ${s.wide}`} aria-labelledby="setup-title">
        <p className={s.brand}>
          <Logo size={28} />
          SDR Workbench
        </p>
        <h1 id="setup-title" className={s.title}>
          Setup needed
        </h1>
        {locked ? (
          <p className={s.lede}>This deployment stays locked until a sign-in password is set. Nothing can be read or changed until then.</p>
        ) : (
          <p className={s.lede}>
            Sign-in is off on this computer (no <code>SDR_PASSWORD</code> is set), so the workbench is open. <Link href="/">Open the workbench</Link>.
            On Vercel it stays locked until the variables below are set.
          </p>
        )}
        <h2 className={s.section}>What to do</h2>
        <ol className={s.steps}>
          <li>In Vercel, open the project, then Settings → Environment Variables.</li>
          <li>Add the variables below for Production (and a separate set, with its own database, for Preview).</li>
          <li>Redeploy, then open this address again and sign in.</li>
        </ol>
        <h2 className={s.section}>Required</h2>
        <VarList items={REQUIRED} />
        <h2 className={s.section}>Optional</h2>
        <VarList items={OPTIONAL} />
        <p className={s.note}>Values are never shown here. Step-by-step instructions: docs/DEPLOY_VERCEL.md in the repository.</p>
      </section>
    </main>
  );
}
