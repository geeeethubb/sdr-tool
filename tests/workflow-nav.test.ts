/**
 * Operating guide deep links and the way back (src/components/workflow/guideNav.ts): ?from accepts only internal app
 * paths, help links keep the rep's exact place (path + query), hashes open the right chapter, and the route list
 * stays in sync with src/app.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  APP_ROUTES,
  GUIDE_CHAPTER_IDS,
  GUIDE_SUBSECTIONS,
  backLabel,
  chapterForHash,
  currentPlace,
  guideHref,
  matchRoute,
  safeFrom,
  sameOriginReferrer,
} from "@/components/workflow/guideNav";

const ROOT = path.resolve(__dirname, "..");

function pageRoutes(dir = path.join(ROOT, "src", "app"), prefix = ""): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (e.name === "api") continue;
      out.push(...pageRoutes(path.join(dir, e.name), `${prefix}/${e.name}`));
    } else if (e.name === "page.tsx") out.push(prefix || "/");
  }
  return out;
}

describe("app routes", () => {
  it("APP_ROUTES lists exactly the pages under src/app", () => {
    expect([...APP_ROUTES].sort()).toEqual(pageRoutes().sort());
  });

  it("matches concrete paths to their route", () => {
    expect(matchRoute("/research/briefs/brief_15e8")).toBe("/research/briefs/[id]");
    expect(matchRoute("/research/searches/ss_1/")).toBe("/research/searches/[id]");
    expect(matchRoute("/calls")).toBe("/calls");
    expect(matchRoute("/campaigns/cmp_1")).toBe("/campaigns/[id]");
    expect(matchRoute("/")).toBe("/");
    expect(matchRoute("/research/briefs")).toBeNull();
    expect(matchRoute("/api/briefs")).toBeNull();
    expect(matchRoute("/nowhere")).toBeNull();
  });
});

describe("safeFrom", () => {
  it("keeps internal app paths with their query and hash", () => {
    expect(safeFrom("/research/briefs/brief_1")).toBe("/research/briefs/brief_1");
    expect(safeFrom("/research/searches/ss_1")).toBe("/research/searches/ss_1");
    expect(safeFrom("/calls?campaign=cmp_1&f=fac_2")).toBe("/calls?campaign=cmp_1&f=fac_2");
    expect(safeFrom("/campaigns/cmp_1?f=fac_2")).toBe("/campaigns/cmp_1?f=fac_2");
    expect(safeFrom("/research#find-similar")).toBe("/research#find-similar");
    expect(safeFrom("  /calls  ")).toBe("/calls");
  });

  it("rejects missing, external, protocol-relative and scheme values", () => {
    expect(safeFrom(undefined)).toBeNull();
    expect(safeFrom(null)).toBeNull();
    expect(safeFrom("")).toBeNull();
    expect(safeFrom(["/calls"])).toBeNull();
    expect(safeFrom("//evil.example")).toBeNull();
    expect(safeFrom("//evil.example/research")).toBeNull();
    expect(safeFrom("https://evil.example/research")).toBeNull();
    expect(safeFrom("http://127.0.0.1:3000/research")).toBeNull();
    expect(safeFrom("javascript:alert(1)")).toBeNull();
    expect(safeFrom("data:text/html,hi")).toBeNull();
    expect(safeFrom("research")).toBeNull();
  });

  it("rejects backslashes, whitespace and control characters (browsers read /\\ as //)", () => {
    expect(safeFrom("/\\evil.example")).toBeNull();
    expect(safeFrom("/research\\..\\evil")).toBeNull();
    expect(safeFrom("/calls?x=a b")).toBeNull();
    expect(safeFrom("/calls\n")).toBe("/calls"); // trimmed
    expect(safeFrom("/ca\tlls")).toBeNull();
    expect(safeFrom("/calls\u0000")).toBeNull();
  });

  it("rejects paths that are not app pages, dot-segment escapes, the guide itself and very long values", () => {
    expect(safeFrom("/admin")).toBeNull();
    expect(safeFrom("/api/briefs")).toBeNull();
    expect(safeFrom("/research/../../evil")).toBeNull();
    expect(safeFrom("/workflow")).toBeNull();
    expect(safeFrom("/workflow?from=%2Fcalls#read-a-brief")).toBeNull();
    expect(safeFrom(`/calls?x=${"a".repeat(700)}`)).toBeNull();
  });
});

describe("guideHref", () => {
  it("builds the same link the brief has always used (encoded from, chapter hash)", () => {
    expect(guideHref("read-a-brief", "/research/briefs/brf_ref")).toBe("/workflow?from=%2Fresearch%2Fbriefs%2Fbrf_ref#read-a-brief");
  });

  it("keeps the query of the place it returns to", () => {
    const href = guideHref("call-and-log", "/calls?campaign=cmp_1&f=fac_2");
    expect(href).toBe("/workflow?from=%2Fcalls%3Fcampaign%3Dcmp_1%26f%3Dfac_2#call-and-log");
    const u = new URL(href, "http://x.test");
    expect(safeFrom(u.searchParams.get("from"))).toBe("/calls?campaign=cmp_1&f=fac_2");
    expect(u.hash).toBe("#call-and-log");
  });

  it("drops an unsafe or missing from", () => {
    expect(guideHref("evaluate-matches", "//evil.example")).toBe("/workflow#evaluate-matches");
    expect(guideHref("evaluate-matches", "https://evil.example")).toBe("/workflow#evaluate-matches");
    expect(guideHref("evaluate-matches", null)).toBe("/workflow#evaluate-matches");
    expect(guideHref("evaluate-matches")).toBe("/workflow#evaluate-matches");
    expect(guideHref("admin-setup")).toBe("/workflow#admin-setup");
  });

  it("currentPlace reads the browser location as a safe from", () => {
    expect(currentPlace({ pathname: "/calls", search: "?f=fac_1" })).toBe("/calls?f=fac_1");
    expect(currentPlace({ pathname: "/workflow", search: "" })).toBeNull();
    expect(currentPlace(null)).toBeNull();
  });
});

describe("chapterForHash", () => {
  it("opens each chapter by its id", () => {
    for (const id of GUIDE_CHAPTER_IDS) expect(chapterForHash(`#${id}`)).toEqual({ chapter: id, anchor: id });
  });

  it("opens the parent chapter of a subsection and keeps the subsection as the anchor", () => {
    expect(GUIDE_SUBSECTIONS["admin-setup"]).toBe("metrics-and-setup");
    expect(chapterForHash("#admin-setup")).toEqual({ chapter: "metrics-and-setup", anchor: "admin-setup" });
  });

  it("ignores anything else", () => {
    expect(chapterForHash("")).toBeNull();
    expect(chapterForHash("#")).toBeNull();
    expect(chapterForHash(null)).toBeNull();
    expect(chapterForHash("#step-1")).toBeNull();
    expect(chapterForHash("#%E0%A4%A")).toBeNull();
    expect(chapterForHash("read-a-brief")).toEqual({ chapter: "read-a-brief", anchor: "read-a-brief" });
  });
});

describe("backLabel", () => {
  const names = { briefs: new Map([["brief_wp", "World Pantry"]]), searches: new Map([["ss_1", "East Bay snack & bakery plants"]]) };

  it("names the record the rep came from when it is known", () => {
    expect(backLabel("/research/briefs/brief_wp", names)).toBe("Back to World Pantry brief");
    expect(backLabel("/research/searches/ss_1", names)).toBe("Back to East Bay snack & bakery plants");
  });

  it("falls back to the kind of page", () => {
    expect(backLabel("/research/briefs/unknown", names)).toBe("Back to the brief");
    expect(backLabel("/research/searches/unknown")).toBe("Back to the matches");
    expect(backLabel("/research")).toBe("Back to Research");
    expect(backLabel("/facilities/fac_1")).toBe("Back to the facility record");
    expect(backLabel("/calls?campaign=c&f=f")).toBe("Back to Calls");
    expect(backLabel("/campaigns/cmp_1?f=fac_2")).toBe("Back to the campaign");
    expect(backLabel("/campaigns")).toBe("Back to Campaigns");
    expect(backLabel("/handoffs/h_1")).toBe("Back to Handoffs");
    expect(backLabel("/metrics")).toBe("Back to Pilot metrics");
    expect(backLabel("/settings")).toBe("Back to Settings");
  });
});

describe("sameOriginReferrer", () => {
  it("offers history.back only for a same-origin page that is not the guide", () => {
    expect(sameOriginReferrer("http://127.0.0.1:3000/calls?f=1", "http://127.0.0.1:3000")).toBe(true);
    expect(sameOriginReferrer("http://127.0.0.1:3000/workflow#read-a-brief", "http://127.0.0.1:3000")).toBe(false);
    expect(sameOriginReferrer("https://evil.example/calls", "http://127.0.0.1:3000")).toBe(false);
    expect(sameOriginReferrer("", "http://127.0.0.1:3000")).toBe(false);
    expect(sameOriginReferrer("not a url", "http://127.0.0.1:3000")).toBe(false);
  });
});
