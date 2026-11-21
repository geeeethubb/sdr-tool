import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/brand/Logo";
import { authMode, setupPlace } from "@/lib/auth/env";
import s from "../login/auth.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Setup needed · SDR Workbench" };

type Var = { names: string[]; text: ReactNode };

/** Environment variables to set on Vercel. Names only: this page is public and never shows (or reads out) a value. */
const REQUIRED: Var[] = [
  {
    names: ["SDR_PASSWORD"],
    text: "The shared sign-in password for the team. A blank or spaces-only value counts as not set. It is never trimmed, so leave no space at the start or end. Changing it signs everyone out.",
  },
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
/**
 * With a Turso database and no Vercel signal: only the sign-in variables are missing (Turso is already set). In
 * .env.local, Next's .env loader would change an unquoted value's edge spaces, a `#` and anything after a `$`, so the
 * password text gives the one form that arrives unchanged (tests/auth-env-file.test.ts).
 */
const TURSO_REQUIRED: Var[] = [
  {
    names: ["SDR_PASSWORD"],
    text: (
      <>
        The shared sign-in password for the team. A blank or spaces-only value counts as not set. In <code>.env.local</code>, put it in double
        quotes and leave out <code>$</code>, <code>\</code> and <code>&quot;</code> (the file loader would change them). Changing it signs
        everyone out.
      </>
    ),
  },
  { names: ["SDR_SESSION_SECRET"], text: "Optional, recommended: a long random value that signs the sign-in cookie. Changing it signs everyone out." },
];
const OPTIONAL: Var[] = [
  { names: ["ANTHROPIC_API_KEY"], text: "Live research with Claude. Without it, the workbench uses saved research only." },
  { names: ["APOLLO_API_KEY"], text: "Contact lookup with Apollo." },
];

function VarList({ items }: { items: Var[] }) {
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
 * "Setup needed" (DESIGN.md §3): without SDR_PASSWORD on Vercel, or with a shared Turso database, every page lands
 * here and every API answers 503 `setup_required` (fail closed). A blank or whitespace-only SDR_PASSWORD counts as
 * unset. With a password configured there is nothing to set up: go to sign-in.
 */
export default function SetupPage() {
  const mode = authMode();
  if (mode === "password") redirect("/login");
  if (mode === "setup_required" && setupPlace() === "either") return <TursoSetup />;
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
            On Vercel, or with a Turso database (<code>TURSO_DATABASE_URL</code>), it stays locked until a password is set.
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

/**
 * Locked because TURSO_DATABASE_URL is set (a shared database) and SDR_PASSWORD is not, with no Vercel signal. That is
 * this computer, or a Vercel deployment that does not expose Vercel's system variables: the server cannot tell which
 * (setupPlace() "either"), so every step names both places.
 */
function TursoSetup() {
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
        <p className={s.lede}>
          This workbench uses a shared Turso database (<code>TURSO_DATABASE_URL</code> is set), so it stays locked until a sign-in password is set.
          Nothing can be read or changed until then.
        </p>
        <h2 className={s.section}>What to do</h2>
        <ol className={s.steps}>
          <li>
            Add <code>SDR_PASSWORD</code>, the password the team will type: on this computer to <code>.env.local</code>; on Vercel in the
            project&apos;s Settings → Environment Variables, for this environment.
          </li>
          <li>Restart the app on this computer, or redeploy on Vercel.</li>
          <li>Open this address again and sign in.</li>
        </ol>
        <p className={s.note}>
          On this computer, to work on its own database without a password instead, remove <code>TURSO_DATABASE_URL</code> from{" "}
          <code>.env.local</code> and restart the app.
        </p>
        <h2 className={s.section}>Variables</h2>
        <VarList items={TURSO_REQUIRED} />
        <p className={s.note}>Values are never shown here. Details: SETUP.md and docs/DEPLOY_VERCEL.md in the repository.</p>
      </section>
    </main>
  );
}
