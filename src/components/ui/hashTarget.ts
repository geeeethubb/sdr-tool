"use client";
/**
 * Hash targets (docs/pilot/IMPLEMENTATION_PLAN.md B10, B12): "#needs-review", "#edit-search", "#ex-<evidenceId>", …
 * open the closed <details> around the target, scroll it below the sticky header and move focus there, so a link
 * from another screen lands on the exact section or excerpt with the keyboard as well as the eye. Form sections
 * ("#find-similar", "#research-company") land on their first field instead (focusFirstField).
 */
import { useEffect } from "react";

const HEADINGS = "h1, h2, h3, h4, h5, h6";

/** Height of the sticky app header (--header-h), read from the document; 56 when unreadable. */
function headerOffset(): number {
  if (typeof window === "undefined") return 56;
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-h"));
  return Number.isFinite(v) ? v : 56;
}

/**
 * Open ancestor <details> (and the target if it is one), scroll it below the sticky header, focus its heading or the
 * element (tabIndex -1), set data-focused="true" until blur. Returns false when the id is not in the DOM.
 */
export function openHashTarget(id: string, opts: { focus?: boolean; block?: ScrollLogicalPosition } = {}): boolean {
  if (typeof document === "undefined") return false;
  const clean = decodeURIComponent((id ?? "").replace(/^#/, ""));
  if (!clean) return false;
  const el = document.getElementById(clean);
  if (!el) return false;

  for (let p: HTMLElement | null = el; p; p = p.parentElement) {
    if (p instanceof HTMLDetailsElement && !p.open) p.open = true;
  }

  const focusEl: HTMLElement =
    (el instanceof HTMLDetailsElement ? (el.querySelector(":scope > summary") as HTMLElement | null) : null) ??
    (el.matches(HEADINGS) ? el : (el.querySelector(HEADINGS) as HTMLElement | null)) ??
    el;

  const block = opts.block ?? "start";
  el.scrollIntoView({ block, behavior: "auto" });
  if (block === "start") {
    const top = el.getBoundingClientRect().top;
    const offset = headerOffset() + 8;
    if (top < offset) window.scrollBy({ top: top - offset, behavior: "auto" });
  }

  el.setAttribute("data-focused", "true");
  const clear = () => {
    el.removeAttribute("data-focused");
    focusEl.removeEventListener("blur", clear);
  };
  if (opts.focus !== false) {
    if (!focusEl.matches("a[href], button, input, select, textarea, summary, [tabindex]")) focusEl.tabIndex = -1;
    focusEl.focus({ preventScroll: true });
    focusEl.addEventListener("blur", clear);
  }
  return true;
}

/** The first field a keyboard user types into inside a form section. */
const FIRST_FIELD = "input:not([type=hidden]):not([disabled]), select, textarea";
/** A field the form marks as the one to land on instead (Research a company prefilled with a company: its location field). */
const LANDING_FIELD = "[data-first-field]:not([disabled])";

/**
 * Land on a form (B10: /research#find-similar, the Edit this search form): scroll the section (an element or its id)
 * below the sticky header and focus its first field — or the field the form marks with data-first-field, when the
 * part already filled in is not where the rep types next. False when the section is not on the page.
 */
export function focusFirstField(target: string | HTMLElement | null | undefined): boolean {
  if (typeof document === "undefined" || !target) return false;
  const el = typeof target === "string" ? document.getElementById(target.replace(/^#/, "")) : target;
  if (!el) return false;
  el.scrollIntoView({ block: "start", behavior: "auto" });
  const top = el.getBoundingClientRect().top;
  const offset = headerOffset() + 8;
  if (top < offset) window.scrollBy({ top: top - offset, behavior: "auto" });
  (el.querySelector<HTMLElement>(LANDING_FIELD) ?? el.querySelector<HTMLElement>(FIRST_FIELD))?.focus({ preventScroll: true });
  return true;
}

/**
 * Calls openHashTarget(location.hash) once `ready` is true and on every hashchange. `skip` true (e.g. a pending
 * sessionStorage scroll restore) suppresses the first run.
 */
export function useHashTarget(ready: boolean, opts: { skip?: boolean } = {}): void {
  const skip = !!opts.skip;
  useEffect(() => {
    if (!ready || typeof window === "undefined") return;
    if (!skip && window.location.hash) openHashTarget(window.location.hash);
    const onHash = () => {
      if (window.location.hash) openHashTarget(window.location.hash);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [ready, skip]);
}
