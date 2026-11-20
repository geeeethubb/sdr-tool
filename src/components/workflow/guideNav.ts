/**
 * Deep links into the SDR operating guide and the way back (pure, unit-tested; safe in client and server code).
 *
 * Contextual help links (brief, matches, calls) open `/workflow?from=<where the rep was>#<chapter>`. `from` is only
 * honored when it is an internal app path: it starts with exactly one "/", has no scheme, backslash, whitespace or
 * control character, resolves to the same origin and names a real app route. Anything else is dropped, so a
 * crafted link can never send the rep to another site.
 */

/** The eight chapters, in reading order. The ids are stable deep links (/workflow#read-a-brief). */
export const GUIDE_CHAPTER_IDS = [
  "run-research",
  "read-a-brief",
  "evaluate-matches",
  "use-a-facility-record",
  "build-a-campaign",
  "call-and-log",
  "referrals-callbacks-meetings",
  "metrics-and-setup",
] as const;

export type ChapterId = (typeof GUIDE_CHAPTER_IDS)[number];

/** Anchors inside a chapter that can be linked on their own; opening one opens its chapter. */
export const GUIDE_SUBSECTIONS: Readonly<Record<string, ChapterId>> = {
  "admin-setup": "metrics-and-setup",
};

/** Every page route of the app (src/app/**\/page.tsx; tests keep this list in sync with the files). */
export const APP_ROUTES = [
  "/",
  "/calls",
  "/campaigns",
  "/campaigns/[id]",
  "/facilities/[id]",
  "/handoffs",
  "/handoffs/[id]",
  "/login",
  "/metrics",
  "/research",
  "/research/briefs/[id]",
  "/research/searches/[id]",
  "/settings",
  "/setup",
  "/workflow",
] as const;

export type AppRoute = (typeof APP_ROUTES)[number];

export function isChapterId(v: string): v is ChapterId {
  return (GUIDE_CHAPTER_IDS as readonly string[]).includes(v);
}

/** The route pattern a pathname belongs to ("/research/briefs/brf_1" → "/research/briefs/[id]"), or null. */
export function matchRoute(pathname: string): AppRoute | null {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const parts = clean.split("/").slice(1);
  for (const route of APP_ROUTES) {
    const want = route.split("/").slice(1);
    if (route === "/") {
      if (clean === "/") return route;
      continue;
    }
    if (want.length !== parts.length) continue;
    if (want.every((w, i) => (w === "[id]" ? parts[i].length > 0 : w === parts[i]))) return route;
  }
  return null;
}

const BASE = "http://workbench.invalid";

/**
 * The internal place to return to, or null. Accepts "/research/searches/ss_1" or "/calls?campaign=c1&f=fac_2"
 * (query and hash kept); rejects "//evil.example", "https://…", "javascript:…", "/\evil", "/workflow…" (the guide
 * itself) and paths that are not app routes.
 */
export function safeFrom(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (!v || v.length > 600) return null;
  if (!v.startsWith("/") || v.startsWith("//")) return null;
  // A backslash reads as "/" in browsers ("/\evil" = "//evil"); whitespace and control characters never belong here.
  if (/[\\\s\u0000-\u001f\u007f]/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v, BASE);
  } catch {
    return null;
  }
  if (u.origin !== BASE) return null;
  const route = matchRoute(u.pathname);
  // Not places to return to: the guide itself, and the sign-in / setup pages (DESIGN.md §3).
  if (!route || route === "/workflow" || route === "/login" || route === "/setup") return null;
  return `${u.pathname}${u.search}${u.hash}`;
}

/** "/workflow?from=%2Fresearch%2Fbriefs%2Fbrf_1#read-a-brief" (the from part only when it is a safe internal path). */
export function guideHref(anchor: ChapterId | keyof typeof GUIDE_SUBSECTIONS, from?: string | null): string {
  const back = safeFrom(from);
  return `/workflow${back ? `?from=${encodeURIComponent(back)}` : ""}#${anchor}`;
}

/** Where the rep is now (path + query), for a help link built in the browser. */
export function currentPlace(loc: Pick<Location, "pathname" | "search"> | null = typeof window !== "undefined" ? window.location : null): string | null {
  return loc ? safeFrom(`${loc.pathname}${loc.search}`) : null;
}

/** The chapter a URL hash opens and the element to bring into view ("#admin-setup" → chapter 8, anchor admin-setup). */
export function chapterForHash(hash: string | null | undefined): { chapter: ChapterId; anchor: string } | null {
  let id = (hash ?? "").replace(/^#/, "").trim();
  try {
    id = decodeURIComponent(id);
  } catch {
    /* keep it raw */
  }
  if (!id) return null;
  if (isChapterId(id)) return { chapter: id, anchor: id };
  const parent = GUIDE_SUBSECTIONS[id];
  return parent ? { chapter: parent, anchor: id } : null;
}

/** Names the back link can use (looked up on the server from the records the workspace already lists). */
export interface BackNames {
  briefs?: ReadonlyMap<string, string>;
  searches?: ReadonlyMap<string, string>;
}

/**
 * Words for the way back: "Back to World Pantry brief", "Back to Harbor snack plants", "Back to Calls",
 * "Back to the campaign", "Back to the facility record". Never empty.
 */
export function backLabel(from: string, names: BackNames = {}): string {
  const u = new URL(from, BASE);
  const route = matchRoute(u.pathname);
  const id = (() => {
    const seg = u.pathname.split("/").filter(Boolean).pop() ?? "";
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  })();
  switch (route) {
    case "/research/briefs/[id]": {
      const n = names.briefs?.get(id);
      return n ? `Back to ${n} brief` : "Back to the brief";
    }
    case "/research/searches/[id]": {
      const n = names.searches?.get(id);
      return n ? `Back to ${n}` : "Back to the matches";
    }
    case "/research":
      return "Back to Research";
    case "/facilities/[id]":
      return "Back to the facility record";
    case "/calls":
      return "Back to Calls";
    case "/campaigns":
      return "Back to Campaigns";
    case "/campaigns/[id]":
      return "Back to the campaign";
    case "/handoffs":
    case "/handoffs/[id]":
      return "Back to Handoffs";
    case "/metrics":
      return "Back to Pilot metrics";
    case "/settings":
      return "Back to Settings";
    default:
      return "Back to where you were";
  }
}

/** True when a referrer is this app (same origin) and not the guide itself: then history.back() returns there. */
export function sameOriginReferrer(referrer: string | null | undefined, origin: string | null | undefined): boolean {
  if (!referrer || !origin) return false;
  try {
    const r = new URL(referrer);
    return r.origin === origin && matchRoute(r.pathname) !== "/workflow";
  } catch {
    return false;
  }
}
