import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Logo } from "@/components/brand/Logo";
import { authMode } from "@/lib/auth/env";
import { sanitizeNext } from "@/lib/auth/session";
import { signedIn } from "@/lib/auth/server";
import { LoginForm } from "./LoginForm";
import s from "./auth.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in · SDR Workbench" };

/**
 * Shared-password sign-in (DESIGN.md §3). `next` is sanitised to a same-site relative path before it reaches the form.
 * Sign-in off locally (no SDR_PASSWORD, no Vercel or Turso variable): nothing to sign into, go straight on. Without a
 * password on Vercel or with a Turso database: /setup. Already signed in: go straight on.
 */
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const next = sanitizeNext(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  const mode = authMode();
  if (mode === "setup_required") redirect("/setup");
  if (mode === "open" || (await signedIn())) redirect(next);
  return (
    <main className={s.page}>
      <section className={s.card} aria-labelledby="login-title">
        <p className={s.brand}>
          <Logo size={28} />
          SDR Workbench
        </p>
        <h1 id="login-title" className={s.title}>
          Sign in
        </h1>
        <p className={s.lede}>Enter the team password to open the workbench.</p>
        <LoginForm next={next} />
        <p className={s.note}>You stay signed in on this browser for 30 days, or until you sign out.</p>
      </section>
    </main>
  );
}
