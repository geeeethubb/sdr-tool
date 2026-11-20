"use client";
/**
 * App header. Every destination is reachable by visible text and keyboard at every width:
 *   wide (>=1100)        brand · primary tabs (icon + text) · utility links (icon + text)
 *   side panel (721-1099) brand · primary tabs (icon + text) · "More" menu (visible word) with the utilities
 *   phone (<=720)        primary tabs (text only) · "More" menu; the brand link hides at <=480 (it duplicates Calls)
 * The current page carries aria-current="page" plus a charcoal underline and heavier weight (never color alone).
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { BookOpen, ChartColumn, ChevronDown, FileOutput, ListChecks, Phone, Search, Settings } from "lucide-react";
import { Logo } from "@/components/brand/Logo";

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
export function moreLabel(pathname: string): string {
  const current = UTILITY_NAV.find((u) => isActive(pathname, u.href));
  return `More: ${UTILITY_NAV.map((u) => u.label).join(", ")}${current ? ` (current page: ${current.label})` : ""}`;
}

export function AppHeader({ currentPath }: { currentPath?: string } = {}) {
  const routerPath = usePathname();
  const pathname = currentPath ?? routerPath ?? "/";
  const moreRef = useRef<HTMLDetailsElement>(null);
  const utilityCurrent = UTILITY_NAV.some((u) => isActive(pathname, u.href));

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
      </nav>
      <details className="header-more" ref={moreRef}>
        <summary className="header-more-btn" aria-label={moreLabel(pathname)} data-current={utilityCurrent || undefined}>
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
        </nav>
      </details>
    </header>
  );
}
