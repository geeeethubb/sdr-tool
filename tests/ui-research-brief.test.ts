import { describe, expect, it } from "vitest";
import type { BriefView, EvidenceView } from "@/lib/api-types";
import type { BriefContent } from "@/lib/types";
import {
  briefRole,
  callPrepFact,
  callPrepOpener,
  callPrepUnknown,
  citedAcceptance,
  citedEvidence,
  citedScope,
  groupEvidence,
  isLocalTargetLayout,
  isSiteVerified,
  leadsWithPrimary,
  localMatchRow,
  localMatchRows,
  normalizeBriefContent,
  sourceCount,
  sourceDatesText,
} from "@/components/research/briefContent";
import { KEY_UNKNOWN, NOW, OPERATOR, SWITCHBOARD, VERIFY_QUESTION, ev, referenceBrief, src, unresolvedBrief } from "./ui-brief-render-fixtures";

describe("normalizeBriefContent", () => {
  it("fills every section of an empty or partial brief without inventing values", () => {
    const c = normalizeBriefContent(undefined);
    expect(c.site).toEqual({
      facilityId: null,
      whatHappensHere: { text: "", status: "hypothesis", evidenceIds: [] },
      facilityType: "unconfirmed",
      address: null,
      territoryLabel: "",
    });
    expect(c.companies.brand).toEqual({ orgId: null, name: null });
    expect(c.worthDiscussing).toEqual({ tags: [], workSteps: [], openQuestions: [] });
    expect(c.whoKnowsTheWork).toEqual({ targetRoles: [], contacts: [], bestRoute: null, emailFallback: null });
    expect(c.talkTrack.followUps).toEqual([]);
    expect(c.formic).toEqual({ internalCustomers: [], publicDeployments: [], possibleIntroductions: [] });
    expect(c.strongestEvidence).toBeNull();
    expect(c.keyUnknown).toBe("");
  });

  it("keeps provided values and drops blank questions / follow-ups", () => {
    const partial = {
      headline: "Reno, NV cracker plant",
      site: { facilityId: "fac_1", facilityType: "production_plant", address: "1080 Hames Way" },
      worthDiscussing: { openQuestions: ["Is case packing manual?", " "] },
      talkTrack: { switchboardOpener: "Hi, this is Nick with Formic.", followUps: ["Who owns that step?", ""] },
      strongestEvidence: { text: "Filing names the expansion", status: "published", evidenceIds: ["e1"] },
    } as unknown as Partial<BriefContent>;
    const c = normalizeBriefContent(partial);
    expect(c.headline).toBe("Reno, NV cracker plant");
    expect(c.site.facilityId).toBe("fac_1");
    expect(c.site.address).toBe("1080 Hames Way");
    expect(c.site.whatHappensHere.text).toBe("");
    expect(c.worthDiscussing.openQuestions).toEqual(["Is case packing manual?"]);
    expect(c.talkTrack.followUps).toEqual(["Who owns that step?"]);
    expect(c.talkTrack.operatorOpener).toBe("");
    expect(c.strongestEvidence).toEqual({ text: "Filing names the expansion", status: "published", evidenceIds: ["e1"] });
  });

  it("keeps siteVerified and verifyQuestion when the stored brief has them, and adds nothing when it does not", () => {
    const c = normalizeBriefContent({ talkTrack: { siteVerified: false, verifyQuestion: "  Who operates the Newark site?  " } } as unknown as Partial<BriefContent>);
    expect(c.talkTrack.siteVerified).toBe(false);
    expect(c.talkTrack.verifyQuestion).toBe("Who operates the Newark site?");
    const old = normalizeBriefContent({ talkTrack: { switchboardOpener: "Hi" } } as unknown as Partial<BriefContent>);
    expect(old.talkTrack).not.toHaveProperty("siteVerified");
    expect(old.talkTrack).not.toHaveProperty("verifyQuestion");
  });
});

/* ------------------------------------------------------------------ */
/* Call prep picks, evidence scope/acceptance, dates, grouping         */
/* ------------------------------------------------------------------ */

const byIdOf = (rows: EvidenceView[]) => new Map(rows.map((e) => [e.id, e] as const));

describe("call prep picks", () => {
  it("site verification: the flag wins; without it an unconfirmed site with no street address is unverified; a held facility is unverified", () => {
    const ref = normalizeBriefContent(referenceBrief().content);
    expect(isSiteVerified(ref)).toBe(true);
    expect(isSiteVerified(ref, "needs_review")).toBe(false);
    expect(isSiteVerified(normalizeBriefContent(unresolvedBrief().content))).toBe(false);
    const legacy = normalizeBriefContent({ ...unresolvedBrief().content, talkTrack: { ...unresolvedBrief().content.talkTrack, siteVerified: undefined } });
    expect(isSiteVerified(legacy)).toBe(false);
    // Positive control: an unconfirmed type with a street address is not flagged by the fallback.
    expect(isSiteVerified(normalizeBriefContent({ ...legacy, site: { ...legacy.site, address: "1 Main St" } }))).toBe(true);
  });

  it("the fact is the verified, site-scoped, sourced line; a hypothesis site line yields to sourced strongest evidence", () => {
    const b = referenceBrief();
    const ref = callPrepFact(normalizeBriefContent(b.content), byIdOf(b.evidence));
    expect(ref?.from).toBe("site");
    expect(ref?.cited.text).toBe("Production plant — crackers");
    const u = unresolvedBrief();
    const ship = callPrepFact(normalizeBriefContent(u.content), byIdOf(u.evidence));
    expect(ship?.from).toBe("strongest");
    expect(ship?.cited.text).toMatch(/Union City/);
  });

  it("a site line supported only by weak evidence loses to a verified strongest-evidence line", () => {
    const b = referenceBrief();
    const weak = b.evidence.map((e) => (e.id === "e_site" ? { ...e, acceptance: "weak" as const } : e));
    const fact = callPrepFact(normalizeBriefContent(b.content), byIdOf(weak));
    expect(fact?.from).toBe("strongest");
  });

  it("the unknown is the key unknown, else the first open question", () => {
    expect(callPrepUnknown(normalizeBriefContent(referenceBrief().content))).toBe(KEY_UNKNOWN);
    const c = normalizeBriefContent({ worthDiscussing: { tags: [], workSteps: [], openQuestions: ["Is case packing manual?"] } } as unknown as Partial<BriefContent>);
    expect(callPrepUnknown(c)).toBe("Is case packing manual?");
    expect(callPrepUnknown(normalizeBriefContent(undefined))).toBeNull();
  });

  it("opener: operator opener for a direct line, switchboard opener otherwise, the verification question for an unresolved site", () => {
    const ref = normalizeBriefContent(referenceBrief().content);
    expect(callPrepOpener(ref, { siteVerified: true, routeType: "direct_line" })).toEqual({ label: "Say this", text: OPERATOR, kind: "operator" });
    expect(callPrepOpener(ref, { siteVerified: true, routeType: "company_line" })?.text).toBe(SWITCHBOARD);
    const ship = normalizeBriefContent(unresolvedBrief().content);
    expect(callPrepOpener(ship, { siteVerified: false, routeType: "corporate_office" })).toEqual({ label: "Verify first", text: VERIFY_QUESTION, kind: "verify" });
    // Without a saved question the next step is shown, never a packaging question.
    const noQ = normalizeBriefContent({ ...unresolvedBrief().content, talkTrack: { ...unresolvedBrief().content.talkTrack, verifyQuestion: null } });
    const fallback = callPrepOpener(noQ, { siteVerified: false, routeType: "corporate_office" });
    expect(fallback?.kind).toBe("next_step");
    expect(fallback?.text).toMatch(/who operates the Newark shipping point/);
    expect(fallback?.text).not.toMatch(/oversees pack/);
  });
});

describe("evidence scope, acceptance and dates", () => {
  const rows = [
    ev("a", { scope: "site", acceptance: "accepted" }),
    ev("b", { scope: "company", acceptance: "weak" }),
    ev("c", { scope: "historical", acceptance: "accepted", source: src("c", { publishedAt: "2022-09-20T12:00:00.000Z" }) }),
    ev("r", { scope: "site", acceptance: "rejected" }),
    ev("n", {}),
  ];
  const byId = byIdOf(rows);

  it("never offers rejected evidence as support; one source per URL", () => {
    expect(citedEvidence(["r", "a", "a", "b"], byId).map((e) => e.id)).toEqual(["a", "b"]);
    expect(citedEvidence(["r"], byId)).toEqual([]);
  });

  it("scope: hypothesis → unverified; the strongest non-rejected scope otherwise; historical carries its year", () => {
    expect(citedScope({ status: "hypothesis", evidenceIds: ["a"] }, byId)).toEqual({ scope: "unverified", year: null });
    expect(citedScope({ status: "published", evidenceIds: ["b", "a"] }, byId)).toEqual({ scope: "site", year: null });
    expect(citedScope({ status: "published", evidenceIds: ["b", "c"] }, byId)).toEqual({ scope: "historical", year: 2022 });
    expect(citedScope({ status: "published", evidenceIds: ["r"] }, byId)).toBeNull();
    expect(citedScope({ status: "published", evidenceIds: ["n"] }, byId)).toBeNull();
  });

  it("acceptance: accepted if any row is accepted (or not yet validated), weak if only weak, null when nothing is validated", () => {
    expect(citedAcceptance({ evidenceIds: ["b", "a"] }, byId)).toBe("accepted");
    expect(citedAcceptance({ evidenceIds: ["b"] }, byId)).toBe("weak");
    expect(citedAcceptance({ evidenceIds: ["r"] }, byId)).toBe("rejected");
    expect(citedAcceptance({ evidenceIds: ["n"] }, byId)).toBeNull();
    expect(citedAcceptance({ evidenceIds: [] }, byId)).toBeNull();
  });

  it("dates always carry their year and their kind; unknown page dates say so", () => {
    expect(sourceDatesText(src("x"), { now: NOW })).toBe("Page date unknown · Retrieved Nov 18, 2026");
    expect(sourceDatesText(src("x", { publishedAt: "2022-09-20T12:00:00.000Z" }), { field: "equipment", now: NOW })).toBe("Documented in 2022 · Retrieved Nov 18, 2026");
    expect(sourceDatesText(src("x", { publishedAt: "2025-08-07T12:00:00.000Z" }), { field: "address", now: NOW })).toBe("Dated Aug 7, 2025 · Retrieved Nov 18, 2026");
    expect(sourceDatesText(src("x"), { retrievedAt: "2026-11-19T12:00:00.000Z", now: NOW })).toBe("Page date unknown · Retrieved Nov 19, 2026");
    expect(sourceDatesText(null, { status: "rep_confirmed", observedAt: "2026-11-20T12:00:00.000Z", now: NOW })).toBe("Page date unknown · Confirmed by rep Nov 20, 2026");
  });
});

describe("groupEvidence", () => {
  it("groups the same excerpt from the same page (whitespace and case ignored) and keeps every row", () => {
    const b = referenceBrief();
    const groups = groupEvidence(b.evidence);
    const dup = groups.find((g) => g.rows.some((r) => r.id === "e_dup1"));
    expect(dup?.rows.map((r) => r.id)).toEqual(["e_dup1", "e_dup2"]);
    expect(groups.reduce((n, g) => n + g.rows.length, 0)).toBe(b.evidence.length);
    // Same page, different excerpts → separate groups; the filing's site line and address stay apart.
    expect(groups.find((g) => g.rows.some((r) => r.id === "e_site"))?.rows.map((r) => r.id)).toEqual(["e_site"]);
    // Filing (site line, address, relationship), the weak menu page, and the about page read twice.
    expect(sourceCount(b.evidence)).toBe(3);
  });

  it("rows without an excerpt group by source and claim; rows without a source never merge", () => {
    const rows = [
      ev("q1", { quote: null, claim: "Role to ask for" }),
      ev("q2", { quote: null, claim: "role to ask for", source: src("q1") }),
      ev("s1", { source: null }),
      ev("s2", { source: null, quote: "Quote s1" }),
    ];
    const groups = groupEvidence(rows);
    expect(groups.map((g) => g.rows.map((r) => r.id))).toEqual([["q1", "q2"], ["s1"], ["s2"]]);
  });
});

/* ------------------------------------------------------------------ */
/* Pilot pass (UB1–UB3): brief role, local matches, source count       */
/* ------------------------------------------------------------------ */

describe("brief role and local matches", () => {
  const d = (over: Partial<BriefView["derivedSearches"][number]>): BriefView["derivedSearches"][number] => ({ id: "ss", name: "Search (Fixture)", resultCount: 0, status: "succeeded", ...over });

  it("the read model's role wins; an older payload falls back to the same rule (outside + a derived search = reference)", () => {
    expect(briefRole({ role: "local_target", status: "ready", territoryStatus: "outside", derivedSearches: [] })).toBe("local_target");
    expect(briefRole({ status: "ready", territoryStatus: "outside", derivedSearches: [d({})] })).toBe("reference");
    expect(briefRole({ status: "ready", territoryStatus: "outside", derivedSearches: [] })).toBeNull();
    expect(briefRole({ status: "ready", territoryStatus: "unverified", derivedSearches: [d({})] })).toBeNull();
    expect(briefRole({ status: "ready", territoryStatus: "inside", derivedSearches: [d({})] })).toBe("local_target");
    expect(briefRole({ status: "needs_site_selection", territoryStatus: "inside", derivedSearches: [] })).toBe("needs_site");
    expect(isLocalTargetLayout({ status: "ready", territoryStatus: "inside", derivedSearches: [] })).toBe(true);
    expect(isLocalTargetLayout({ status: "ready", territoryStatus: "unverified", derivedSearches: [] })).toBe(false);
  });

  it("variants from the counts (never loosened) and the order they lead in", () => {
    expect(localMatchRow(d({ eligibleCount: 2, reviewCount: 1, resultCount: 5 })).variant).toBe("eligible");
    expect(localMatchRow(d({ eligibleCount: 0, reviewCount: 3, resultCount: 8 })).variant).toBe("held");
    expect(localMatchRow(d({ eligibleCount: 0, reviewCount: 0, resultCount: 2 })).variant).toBe("zero");
    expect(localMatchRow(d({ resultCount: 4 })).variant).toBe("unreviewed");
    expect(localMatchRow(d({ resultCount: 0 })).variant).toBe("zero");
    expect(localMatchRow(d({ status: "pending" })).variant).toBe("running");
    expect(localMatchRow(d({ status: "failed" })).variant).toBe("failed");
    const rows = localMatchRows([d({ id: "a", status: "failed" }), d({ id: "b", eligibleCount: 0, reviewCount: 2 }), d({ id: "c", eligibleCount: 1, reviewCount: 0 })]);
    expect(rows.map((r) => r.search.id)).toEqual(["c", "b", "a"]);
    expect(rows.map((r) => leadsWithPrimary(r.variant))).toEqual([true, true, false]);
  });

  it("sources are counted per document (scheme, www., fragment and trailing slash aside); research notes are not sources", () => {
    const rows = [
      ev("a", { source: src("a", { url: "https://www.Example.test/about/" }) }),
      ev("b", { source: src("b", { url: "http://example.test/about#team" }) }),
      ev("q", { field: "question", source: null, quote: null }),
    ];
    expect(sourceCount(rows)).toBe(1);
  });
});
