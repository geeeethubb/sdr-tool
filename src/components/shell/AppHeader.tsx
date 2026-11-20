"use client";
/**
 * App header. Every destination is reachable by visible text and keyboard at every width:
 *   wide (>=1100)        brand · primary tabs (icon + text) · utility links (icon + text)
 *   side panel (721-1099) brand · primary tabs (icon + text) · "More" menu (visible word) with the utilities
 *   phone (<=720)        primary tabs (text only) · "More" menu; the brand link hides at <=480 (it duplicates Calls)
 * The current page carries aria-current="page" plus a charcoal underline and heavier weight (never color alone).
 * When sign-in is on (`signOut`, a boolean the root layout computes on the server) a "Sign out" button follows the
 * utilities and ends the "More" menu. /login and /setup render no header: there is nowhere to go before signing in.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BookOpen, ChartColumn, ChevronDown, FileOutput, ListChecks, LogOut, Phone, Search, Settings } from "lucide-react";
import { Logo } from "@/components/brand/Logo";
import { api } from "@/lib/client/api";
import styles from "./AppHeader.module.css";

export const PRIMARY_NAV = [
  { href: "/calls", label: "Calls", icon: Phone },
  { href: "/research", label: "Research", icon: Search },
  { href: "/campaigns", label: "Campaigns", icon: ListChecks },
  { href: "/workflow", label: "Workflow", icon: BookOpen },
] as const;

export const UTILITY_NAV = [
  { href: "/handoffs", label: "Handoffs", icon: FileOutput },
  { href: "/metrics", label: "Pilot metrics", icon: ChartColumn },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

/** Research stays current on facility records (they are opened from Research). */
export function isActive(pathname: string, href: string): boolean {
  if (href === "/research") return pathname.startsWith("/research") || pathname.startsWith("/facilities");
  return pathname === href || pathname.startsWith(href + "/");
}

/** Accessible name of the "More" summary: starts with its visible word, names what is inside and the current page. */
export function moreLabel(pathname: string, signOut = false): string {
  const current = UTILITY_NAV.find((u) => isActive(pathname, u.href));
  const items = [...UTILITY_NAV.map((u) => u.label), ...(signOut ? ["Sign out"] : [])];
  return `More: ${items.join(", ")}${current ? ` (current page: ${current.label})` : ""}`;
}

/** Pages shown before sign-in (or instead of the app when setup is needed): no navigation header. */
export function isBarePage(pathname: string): boolean {
  return /^\/(login|setup)(\/|$)/.test(pathname);
}

/** POST /api/auth/logout, then open /login. If the server could not be reached, the label says to try again. */
function SignOutButton({ className }: { className: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        setFailed(false);
        try {
          await api<{ ok: true }>("/api/auth/logout", { method: "POST" });
          window.location.assign("/login");
        } catch {
          setFailed(true);
          setBusy(false);
        }
      }}
    >
      <LogOut size={16} aria-hidden />
      {busy ? "Signing out…" : failed ? "Sign out (try again)" : "Sign out"}
    </button>
  );
}

export function AppHeader({ currentPath, signOut = false }: { currentPath?: string; signOut?: boolean } = {}) {
  const routerPath = usePathname();
  const pathname = currentPath ?? routerPath ?? "/";
  const moreRef = useRef<HTMLDetailsElement>(null);
  const utilityCurrent = UTILITY_NAV.some((u) => isActive(pathname, u.href));
  const bare = isBarePage(pathname);

  // Close the "More" menu after navigating, on Escape, and on a click outside it.
  useEffect(() => {
    if (moreRef.current) moreRef.current.open = false;
  }, [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && moreRef.current?.open) {
        moreRef.current.open = false;
        moreRef.current.querySelector("summary")?.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const el = moreRef.current;
      if (el?.open && !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, []);

  if (bare) return null;

  return (
    <header className="app-header">
      <Link href="/calls" className="brand" aria-label="SDR Workbench home">
        <Logo size={24} />
        <span className="brand-text">SDR Workbench</span>
      </Link>
      <nav className="tabs" aria-label="Primary">
        {PRIMARY_NAV.map((t) => (
          <Link key={t.href} href={t.href} className="tab" aria-current={isActive(pathname, t.href) ? "page" : undefined}>
            <t.icon className="tab-icon" size={16} aria-hidden />
            {t.label}
          </Link>
        ))}
      </nav>
      {/* Wide screens: the utilities as text links. Narrower: the same links inside the labeled "More" menu. */}
      <nav className="header-utils" aria-label="Utilities">
        {UTILITY_NAV.map((u) => (
          <Link key={u.href} href={u.href} className="util-link" aria-current={isActive(pathname, u.href) ? "page" : undefined}>
            <u.icon size={16} aria-hidden />
            {u.label}
          </Link>
        ))}
        {signOut ? <SignOutButton className={`util-link ${styles.signOut}`} /> : null}
      </nav>
      <details className="header-more" ref={moreRef}>
        <summary className="header-more-btn" aria-label={moreLabel(pathname, signOut)} data-current={utilityCurrent || undefined}>
          More
          <ChevronDown size={16} aria-hidden />
        </summary>
        <nav className="header-more-menu" aria-label="More">
          {UTILITY_NAV.map((u) => (
            <Link key={u.href} href={u.href} aria-current={isActive(pathname, u.href) ? "page" : undefined}>
              <u.icon size={16} aria-hidden />
              {u.label}
            </Link>
          ))}
          {signOut ? <SignOutButton className={styles.menuSignOut} /> : null}
        </nav>
      </details>
    </header>
  );
}
