/**
 * Credibility review — openers, questions and briefs (docs/audit/analysis/U1-credibility.md §2.3, §2.5, §2.8, §3.2).
 *   - An unresolved site gets a site-verification opener (siteVerified false, verifyQuestion set) instead of
 *     "who oversees packaging"; a verified site keeps the packaging opener (positive control).
 *   - Questions are grammatical for work steps and pack formats.
 *   - Briefs state only accepted evidence: rejected claims never appear, weak ones read as needs-review.
 *   - Malformed contact names are held; place names are not contacts.
 *   - Peers follow the match classification (no CPG-only peers for a service company; held facilities never peers).
 *   - rebuildBriefs is deterministic, repeatable, scope-aware, logs the previous content and lets rep decisions win.
 * Synthetic businesses only (*.test domains), temp databases.
 */
import { afterEach, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { addEvidence, setFacilityTag, upsertContact, upsertFacility, upsertOrganization, upsertPhone, upsertRoute, upsertSource } from "@/lib/repo";
import type { BriefContent, CompanyResearchInput, EvidenceStatus, FacilityType, TagKind } from "@/lib/types";
import { buildTalkTrack, identityQuestion } from "@/lib/talktrack";
import { buildBrief, handlingQuestion, siteStepQuestion, unconfirmedHandlingQuestion, volumeQuestion } from "@/lib/research/brief";
import { unsupportedPresuppositions } from "@/lib/questions";
import { acceptedFacilityTags, heldSiteQuestion, rebuildBriefs, revalidateContactsAndRoutes, revalidateEvidence } from "@/lib/review/content";
import { resetProviderCache } from "@/lib/research/providers";

const NOW = "2026-11-18T18:00:00.000Z";

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

afterEach(() => {
  delete process.env.SDR_NAME;
  resetProviderCache();
});

/* ------------------------------------------------------------------ */
/* Talk track (pure)                                                   */
/* ------------------------------------------------------------------ */

describe("buildTalkTrack — site verification first (U1 §2.8)", () => {
  const site = {
    verified: false,
    observation: "I saw Newark listed as a shipping point for Example Pantry.",
    questionThere: "Does your team operate a site there, and who could confirm what work happens there?",
    question: "Does your team operate a site in Newark, and who could confirm what work happens there?",
    place: "Newark",
  };

  it("an unresolved site: the opener verifies the site; a usable operating question moves to the follow-ups", () => {
    const t = buildTalkTrack({ sdrName: "Nick", city: "Newark", facilityType: "unconfirmed", operatingQuestion: "Who oversees packing for variety packs?", confirmed: ["kitting"], site });
    expect(t.switchboardOpener).toBe(
      "Hi, this is Nick with Formic. I saw Newark listed as a shipping point for Example Pantry. Does your team operate a site there, and who could confirm what work happens there?",
    );
    expect(t.switchboardOpener).not.toMatch(/oversees packaging/);
    expect(t.siteVerified).toBe(false);
    expect(t.verifyQuestion).toBe(site.question);
    expect(t.question).toBe(site.question);
    expect(t.followUps[0]).toBe("Who oversees packing for variety packs?");
    expect(t.voicemail).toContain("confirm who operates the Newark location");
    // Unconfirmed variety packs: the presupposing question is dropped from the follow-ups (C3, talktrack follow-up path).
    const guarded = buildTalkTrack({ sdrName: "Nick", city: "Newark", facilityType: "unconfirmed", operatingQuestion: "Who oversees packing for variety packs?", site });
    expect(guarded.followUps).toEqual(["Who would know what work happens at that site day to day?"]);
    expect(guarded.unconfirmedNote).toBe("Packing method unconfirmed");
  });

  it("positive control: a verified site gets the reception opener and keeps an operating question about a confirmed step", () => {
    const t = buildTalkTrack({
      sdrName: "Nick",
      city: "Reno",
      facilityType: "production_plant",
      workSteps: ["case packing"],
      operatingQuestion: "Who owns the handoff to shipping cases?",
      site: { ...site, verified: true },
    });
    // The same reception line as Calls and the facility page (callprep.receptionOpener, decision 6).
    expect(t.switchboardOpener).toBe("Hi, this is Nick with Formic. I'm trying to reach whoever oversees packing at the Reno plant. Are you the right person?");
    expect(t.question).toBe("Who owns the handoff to shipping cases?");
    expect(t.siteVerified).toBeUndefined();
    expect(t.unconfirmedNote).toBeNull();
    expect(buildTalkTrack({ sdrName: "Nick", city: "Reno", facilityType: "production_plant" }).switchboardOpener).toBe(
      "Hi, this is Nick with Formic. I'm trying to reach whoever oversees packing at the Reno plant. Are you the right person?",
    );
    // The facility-name suffix names the site when there is one.
    expect(buildTalkTrack({ sdrName: "Nick", city: "Alameda", facilityType: "production_plant", facilityName: "Example Breads — Harbor Point bakery" }).switchboardOpener).toBe(
      "Hi, this is Nick with Formic. I'm trying to reach whoever oversees packing at the Harbor Point bakery. Are you the right person?",
    );
  });

  it("an operating question that names an unconfirmed step is not used (C1); the open packing question replaces it", () => {
    const t = buildTalkTrack({ sdrName: "Nick", city: "Reno", facilityType: "production_plant", products: ["crackers"], operatingQuestion: "Who owns the handoff from packaged crackers to shipping cases?" });
    expect(t.question).toBe("How do finished crackers get packed for shipping today?");
    expect(t.unconfirmedNote).toBe("Packing method unconfirmed");
    // The bakery case from the review: bread confirmed, bagging not; the wholesale channel comes from the caller.
    const bakery = buildTalkTrack({
      sdrName: "Nick",
      city: "Alameda",
      facilityType: "production_plant",
      products: ["bread"],
      workSteps: ["slicing"],
      channel: "wholesale orders",
      operatingQuestion: "How are bagged loaves grouped into wholesale orders?",
    });
    expect(bakery.question).toBe("How does finished bread get packed for wholesale orders today?");
    expect(unsupportedPresuppositions(bakery.operatorOpener, ["bread", "slicing"])).toEqual([]);
    // Kit and pallet questions only for confirmed steps.
    expect(buildTalkTrack({ sdrName: "Nick", city: "Newark", facilityType: "fulfillment_center", workSteps: ["kitting"] }).question).toBe(
      "Who oversees packing when the same assortment runs for several customers?",
    );
    expect(buildTalkTrack({ sdrName: "Nick", city: "Newark", facilityType: "production_plant", workSteps: ["palletizing"] }).question).toBe(
      "How does finished product get onto pallets at the end of the line today?",
    );
    expect(buildTalkTrack({ sdrName: "Nick", city: "Newark", facilityType: "production_plant" }).question).toBe("How does finished product get packed for shipping today?");
  });

  it("an identity under review asks who is at the address, never a packing question", () => {
    expect(identityQuestion({ suggestedName: "Example Cookie Factory", street: "221 Main St", city: "Oakland" })).toBe("Is this Example Cookie Factory at 221 Main St in Oakland?");
    expect(identityQuestion({ street: "530 Dock St", city: "Oakland" })).toBe("Who operates the site at 530 Dock St in Oakland, and what work happens there?");
    expect(identityQuestion({ city: "Newark" })).toBe("Who operates the Newark location, and what work happens there?");
  });

  it("verb agreement: plural products 'do … get packed', mass nouns 'does' (no 'the chocolate come off the line')", () => {
    // Products only: the open packing question (no shipping cases presupposed; C1).
    const q = (products: string[]) => buildTalkTrack({ sdrName: "Nick", city: "Berkeley", facilityType: "production_plant", products }).question;
    expect(q(["crackers"])).toBe("How do finished crackers get packed for shipping today?");
    expect(q(["chocolate"])).toBe("How does finished chocolate get packed for shipping today?");
    expect(q(["hummus"])).toBe("How does finished hummus get packed for shipping today?");
    expect(q(["baked goods"])).toBe("How do finished baked goods get packed for shipping today?");
    // Positive control: case packing confirmed.
    const packed = (products: string[]) =>
      buildTalkTrack({ sdrName: "Nick", city: "Berkeley", facilityType: "production_plant", products, workSteps: ["case packing"] }).question;
    expect(packed(["crackers"])).toBe("Once the crackers are packed, how do they get into shipping cases?");
    expect(packed(["coffee"])).toBe("Once the coffee is packed, how does it get into shipping cases?");
  });

  it("grammatical questions for work steps and pack formats", () => {
    // A confirmed pack format alone: no unconfirmed case step (pilot review finding 13). "…and into cases" only when
    // the guard finds case packing or shipping cases confirmed.
    expect(handlingQuestion({ kind: "pack_format", value: "sealed retail packs" })).toBe("How do sealed retail packs get filled today — by hand or on a machine?");
    expect(handlingQuestion({ kind: "pack_format", value: "sealed retail packs" }, ["sealed retail packs", "case packing"])).toBe(
      "How do sealed retail packs get filled and into cases today — by hand or on a machine?",
    );
    expect(handlingQuestion({ kind: "work_step", value: "case packing" })).toBe("Is case packing done by hand today?");
    expect(siteStepQuestion({ kind: "pack_format", value: "bags" })).toBe("Are products packed in bags at this site?");
    expect(siteStepQuestion({ kind: "work_step", value: "bagging" })).toBe("Is bagging done at this site?");
    // A value the taxonomy only knows as a pack format reads as one even when stored as a work step.
    expect(siteStepQuestion({ kind: "work_step", value: "variety packs" })).toBe("Are products packed in variety packs at this site?");
    // An unconfirmed handling step: one question whether it happens here and how (C3).
    expect(unconfirmedHandlingQuestion({ kind: "work_step", value: "case packing" })).toBe("Is case packing done at this site — and if so, by hand or on a machine?");
    expect(unconfirmedHandlingQuestion({ kind: "pack_format", value: "sealed retail packs" })).toBe(
      "Are products packed in sealed retail packs at this site — and if so, by hand or on a machine?",
    );
  });
});

/* ------------------------------------------------------------------ */
/* Briefs on a temp database                                           */
/* ------------------------------------------------------------------ */

interface Plant {
  org: string;
  fac: string;
  src: string;
}

function plant(
  db: DB,
  key: string,
  opts: {
    city: string;
    state?: string;
    zip?: string;
    street?: string | null;
    type?: FacilityType;
    typeStatus?: EvidenceStatus;
    tags?: [TagKind, string, EvidenceStatus, string | null][];
    territory?: "inside" | "outside";
  },
): Plant {
  const domain = `${key}.test`;
  const name = key
    .split("-")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
  const org = upsertOrganization(db, { name, domain, website: `https://${domain}/`, provenance: "live" });
  const fac = upsertFacility(db, {
    name: `${name} — ${opts.city} site`,
    operatorOrgId: org,
    addressLine: opts.street === undefined ? `100 ${name} Way` : opts.street,
    city: opts.city,
    state: opts.state ?? "CA",
    zip: opts.zip ?? null,
    facilityType: opts.type ?? "production_plant",
    facilityTypeStatus: opts.typeStatus ?? "published",
    website: `https://${domain}/`,
    provenance: "live",
  });
  db.prepare(`UPDATE facilities SET territory_status = ? WHERE id = ?`).run(opts.territory ?? "inside", fac);
  const src = upsertSource(db, { url: `https://${domain}/about`, title: "About", provider: "claude", provenance: "live", retrievedAt: NOW });
  for (const [kind, value, status, quote] of opts.tags ?? []) {
    const ev = quote
      ? addEvidence(db, { subjectType: "facility", subjectId: fac, field: kind, claim: `${kind}: ${value}`, value, status, quote, sourceId: src, observedAt: NOW, provenance: "live", runId: "run_x", retrievedAt: NOW })
      : null;
    setFacilityTag(db, fac, kind, value, status, ev);
  }
  return { org, fac, src };
}

function phoneRoute(db: DB, p: Plant, raw: string, routeType: "facility_switchboard" | "corporate_office" | "company_line", label: string, quote: string): void {
  const ev = addEvidence(db, { subjectType: "facility", subjectId: p.fac, field: "phone", claim: label, value: raw, status: "published", quote, sourceId: p.src, observedAt: NOW, provenance: "live", runId: "run_x", retrievedAt: NOW });
  const phone = upsertPhone(db, { raw, kind: routeType === "corporate_office" ? "corporate" : "switchboard", facilityId: p.fac, provenance: "live", evidenceId: ev, sourceDate: NOW })!;
  upsertRoute(db, { facilityId: p.fac, phoneId: phone, routeType, label, provenance: "live", evidenceId: ev, sourceDate: NOW });
}

const input = (query: string, hints: CompanyResearchInput["hints"] = {}): CompanyResearchInput => ({ query, hints });

/** A cracker plant in Reno (verified site) with accepted, weak and rejected claims and three kinds of contact names. */
function crackerWorld(db: DB) {
  const ref = plant(db, "example-crackers", {
    city: "Reno",
    state: "NV",
    street: "100 Cracker Way",
    territory: "outside",
    tags: [
      ["product", "crackers", "published", "Our Reno plant bakes crackers and packs them into cases."],
      ["product", "seafood", "published", "Major allergens are milk, egg, wheat, soy, fish, shellfish and sesame."],
      ["product", "snacks", "published", "- [Snack Packs](https://example-crackers.test/collections/snack-packs)"],
      ["pack_format", "bags", "hypothesis", null],
    ],
  });
  phoneRoute(db, ref, "(775) 555-0100", "facility_switchboard", "Plant front desk", "100 Cracker Way, Reno, NV · Plant front desk (775) 555-0100");
  const malformedEv = addEvidence(db, {
    subjectType: "facility",
    subjectId: ref.fac,
    field: "contact",
    claim: "Before Dana Ruiz, automation engineer",
    status: "published",
    quote: "Before Dana Ruiz, automation engineer, arrived at the plant…",
    sourceId: ref.src,
    observedAt: NOW,
    provenance: "live",
    runId: "run_x",
  });
  upsertContact(db, { facilityId: ref.fac, orgId: ref.org, fullName: "Before Dana Ruiz", title: "automation engineer", provenance: "live", evidenceId: malformedEv });
  upsertContact(db, { facilityId: ref.fac, orgId: ref.org, fullName: "Dana Hill", title: "Plant Manager", roleCategory: "plant_ops", provenance: "live" });
  upsertContact(db, { facilityId: ref.fac, orgId: ref.org, fullName: "Reno", title: "Operations", provenance: "live" });
  // Peers: an eligible bakery (same family, accepted), a held facility, a weak-only one, and a CPG-only shop.
  const bakery = plant(db, "loaf-bakery", { city: "Alameda", tags: [["product", "bread", "published", "Our Alameda bakery bakes bread for grocery stores every night."]] });
  const held = plant(db, "held-crackers", { city: "Oakland", tags: [["product", "crackers", "published", "The Oakland plant bakes crackers daily."]] });
  db.prepare(`UPDATE facilities SET review_status = 'needs_review', review_reasons_json = ? WHERE id = ?`).run(
    JSON.stringify([{ code: "directory_or_map_page", text: "Identity unresolved: a directory page" }]),
    held.fac,
  );
  const menuOnly = plant(db, "menu-crackers", { city: "Berkeley", tags: [["product", "crackers", "published", "- [Crackers](https://menu-crackers.test/collections/crackers)"]] });
  return { ref, bakery, held, menuOnly };
}

describe("buildBrief — accepted evidence only", () => {
  it("states only accepted claims; weak ones read unconfirmed; rejected ones never appear", () => {
    const db = tmpDb();
    const { ref } = crackerWorld(db);
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: ref.org, facilityId: ref.fac, input: input("Example Crackers"), provenance: "live" }).content;
    expect(c.site.whatHappensHere.text).toBe("Production plant — crackers");
    expect(c.worthDiscussing.tags).toContainEqual({ kind: "product", value: "crackers", status: "published" });
    expect(c.worthDiscussing.tags.some((t) => t.value === "seafood")).toBe(false);
    expect(c.worthDiscussing.tags).toContainEqual({ kind: "product", value: "snacks", status: "hypothesis" }); // weak: shown, not as a fact
    expect(JSON.stringify(c)).not.toMatch(/seafood/i);
    expect(c.strongestEvidence?.text ?? "").not.toMatch(/allergen|Snack Packs/);
    expect(c.worthDiscussing.openQuestions).toContain("Are products packed in bags at this site?");
    expect(c.worthDiscussing.openQuestions.some((q) => /^Bags at this site\?$/.test(q))).toBe(false);
  });

  it("a weak work step reads as needs review (never as a fact); a process word from a product name is not listed as a step", () => {
    const db = tmpDb();
    const p = plant(db, "example-deli", {
      city: "Fairfield",
      street: "200 Deli Way",
      territory: "outside",
      tags: [
        ["product", "deli meats", "published", "Our Fairfield plant slices deli meats for retail."],
        ["work_step", "case packing", "published", "- [Case Packing](https://example-deli.test/services/case-packing)"],
        ["process", "roasting", "published", "Honey Roasted Turkey Breast"],
      ],
    });
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Example Deli"), provenance: "live" }).content;
    const steps = c.worthDiscussing.workSteps.map((w) => `${w.text} [${w.status}]`);
    expect(steps).toContain("Case packing? — needs review: only weak evidence (menu link on the company's own site (a catalog hint, not a statement about the work)) [hypothesis]");
    expect(steps.some((w) => /^Roasting/.test(w))).toBe(false);
    expect(c.worthDiscussing.tags).toContainEqual({ kind: "process", value: "roasting", status: "hypothesis" });
    expect(c.worthDiscussing.tags).toContainEqual({ kind: "work_step", value: "case packing", status: "hypothesis" });
  });

  it("a verified site keeps the packaging opener (positive control) and the route by its type", () => {
    const db = tmpDb();
    const { ref } = crackerWorld(db);
    revalidateEvidence(db, { now: new Date(NOW) });
    revalidateContactsAndRoutes(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: ref.org, facilityId: ref.fac, input: input("Example Crackers"), provenance: "live" }).content;
    expect(c.talkTrack.siteVerified).toBe(true);
    expect(c.talkTrack.verifyQuestion).toBeNull();
    expect(c.talkTrack.switchboardOpener).toBe("Hi, this is Nick with Formic. I'm trying to reach whoever oversees packing at the Reno site. Are you the right person?");
    expect(c.whoKnowsTheWork.bestRoute).toMatchObject({ routeType: "facility_switchboard" });
    expect(c.whoKnowsTheWork.bestRoute?.summary).toBe("Facility switchboard (775) 555-0100 · page date unknown, retrieved Nov 18, 2026");
    expect(c.nextStep).toBe("Call the facility switchboard (775) 555-0100 and ask for the packaging manager.");
  });

  it("malformed names are held for review, place names are not contacts, good names lead (positive control)", () => {
    const db = tmpDb();
    const { ref } = crackerWorld(db);
    // Before the pass the brief already applies the rule; after it, the stored review gives the same labels.
    for (const pass of [false, true]) {
      if (pass) revalidateContactsAndRoutes(db, { now: new Date(NOW) });
      const c = buildBrief(db, { orgId: ref.org, facilityId: ref.fac, input: input("Example Crackers"), provenance: "live" }).content;
      const labels = c.whoKnowsTheWork.contacts.map((x) => `${x.label} [${x.status}]`);
      expect(labels[0]).toBe("Dana Hill — Plant Manager [published]");
      expect(labels).toContain("Name needs review: Before Dana Ruiz (suggested: Dana Ruiz) — automation engineer [hypothesis]");
      expect(labels.some((l) => /^Reno\b/.test(l))).toBe(false);
    }
  });

  it("peers follow the classification: accepted same-family eligible sites only", () => {
    const db = tmpDb();
    const { ref, bakery, held, menuOnly } = crackerWorld(db);
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: ref.org, facilityId: ref.fac, input: input("Example Crackers"), provenance: "live" }).content;
    expect(c.peers.map((p) => p.facilityId)).toEqual([bakery.fac]);
    expect(c.peers[0]).toMatchObject({ kind: "company_peer", reason: "Same product family in Alameda: makes bread" });
    expect(c.peers.some((p) => p.facilityId === held.fac || p.facilityId === menuOnly.fac)).toBe(false);
  });
});

/** A service company whose only site is a ship point with no street address, a corporate line and a client example. */
function pantryWorld(db: DB) {
  const ref = plant(db, "example-pantry", { city: "Newark", street: null, type: "unconfirmed", typeStatus: "hypothesis", territory: "outside" });
  addEvidence(db, {
    subjectType: "facility",
    subjectId: ref.fac,
    field: "location",
    claim: "Newark, CA is listed as an F.O.B. ship point for wholesale orders; the page does not name who operates it.",
    status: "published",
    quote: "F.O.B. Newark, CA",
    sourceId: ref.src,
    observedAt: NOW,
    provenance: "live",
    runId: "run_x",
  });
  phoneRoute(db, ref, "(516) 555-0100", "corporate_office", "Wholesale Department (corporate line)", "Call the Wholesale Department at (516) 555-0100");
  const orgEv = (field: string, value: string, quote: string) =>
    addEvidence(db, { subjectType: "organization", subjectId: ref.org, field, claim: `${field}: ${value}`, value, status: "published", quote, sourceId: ref.src, observedAt: NOW, provenance: "live", runId: "run_x" });
  orgEv("product", "chocolate", "Experts in shipping temperature sensitive products (e.g., chocolate, freeze damage)");
  orgEv("product", "gift sets", "We assemble gift sets and variety packs for brands.");
  orgEv("work_step", "kitting", "We support kitting for variety packs and gift sets.");
  // A chocolate maker and a CPG-only shop must not become peers of a service company.
  plant(db, "bar-chocolate", { city: "Berkeley", tags: [["product", "chocolate", "published", "We craft all of our chocolate at our Berkeley factory."]] });
  plant(db, "gift-shop", { city: "Oakland", tags: [["product", "gift sets", "published", "Our Oakland shop assembles gift sets for the holidays."]] });
  return { ref };
}

describe("buildBrief — questions name only confirmed steps (docs/pilot/IMPLEMENTATION_PLAN.md BC2)", () => {
  /** A bakery like the review's example: bread and slicing confirmed; bagging and case packing only hypotheses. */
  function bakeryWorld(db: DB, questions: [string, string][]) {
    const p = plant(db, "harbor-loaf", {
      city: "Alameda",
      street: "707 Harbor Way",
      tags: [
        ["product", "bread", "published", "The Alameda bakery bakes bread for wholesale customers across the region."],
        ["work_step", "slicing", "published", "Bread slicer, one unit, installed at the Alameda bakery."],
        ["work_step", "bagging", "hypothesis", null],
        ["work_step", "case packing", "hypothesis", null],
      ],
    });
    for (const [q, observedAt] of questions) {
      addEvidence(db, { subjectType: "facility", subjectId: p.fac, field: "question", claim: q, value: q, status: "hypothesis", observedAt, provenance: "saved" });
    }
    phoneRoute(db, p, "(510) 555-0142", "company_line", "Company number (site footer)", "Call us (510) 555-0142");
    revalidateEvidence(db, { now: new Date(NOW) });
    return p;
  }

  it("a stored question that presupposes bagging is not used; the open question with the wholesale channel is", () => {
    const db = tmpDb();
    const p = bakeryWorld(db, [["How are bagged loaves grouped into wholesale orders?", "2022-09-20"]]);
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Harbor Loaf"), provenance: "live" }).content;
    expect(c.talkTrack.siteVerified).toBe(true);
    expect(c.talkTrack.question).toBe("How does finished bread get packed for wholesale orders today?");
    expect(c.talkTrack.unconfirmedNote).toBe("Packing method unconfirmed");
    const confirmed = acceptedFacilityTags(db, p.fac).map((t) => t.value);
    expect([...confirmed].sort()).toEqual(["bread", "slicing"]);
    for (const text of [c.talkTrack.question, c.talkTrack.switchboardOpener, c.talkTrack.operatorOpener, ...c.talkTrack.followUps, c.nextStep]) {
      expect(unsupportedPresuppositions(text, confirmed), text).toEqual([]);
    }
    // Unconfirmed handling steps are asked about once each, never "Is bagging done by hand today?".
    expect(c.worthDiscussing.openQuestions[0]).toBe("Is bagging done at this site — and if so, by hand or on a machine?");
    expect(c.worthDiscussing.openQuestions).not.toContain("Is bagging done at this site?");
    expect(c.worthDiscussing.openQuestions).toContain("Is case packing done at this site?");
    expect(c.worthDiscussing.openQuestions).toContain("How much finished product goes out on a typical production day?");
  });

  it("the newest usable stored question wins; a hint is used only when no stored question is usable", () => {
    const db = tmpDb();
    const p = bakeryWorld(db, [
      ["How are bagged loaves grouped into wholesale orders?", "2022-09-20"],
      ["How do finished loaves get packed for wholesale orders today?", "2026-11-18"],
    ]);
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Harbor Loaf", { operatingQuestion: "Who slices the bread before it ships?" }), provenance: "live" }).content;
    expect(c.talkTrack.question).toBe("How do finished loaves get packed for wholesale orders today?");
    const db2 = tmpDb();
    const p2 = bakeryWorld(db2, [["How are bagged loaves grouped into wholesale orders?", "2022-09-20"]]);
    const hinted = buildBrief(db2, { orgId: p2.org, facilityId: p2.fac, input: input("Harbor Loaf", { operatingQuestion: "Who slices the bread before it ships?" }), provenance: "live" }).content;
    expect(hinted.talkTrack.question).toBe("Who slices the bread before it ships?");
  });

  it("a confirmed handling step keeps the by-hand question (positive control)", () => {
    const db = tmpDb();
    const p = plant(db, "case-crackers", {
      city: "Reno",
      street: "1 Case Way",
      tags: [
        ["product", "crackers", "published", "Our Reno plant bakes crackers."],
        ["work_step", "case packing", "published", "Crackers are packed into shipping cases at the end of the line."],
      ],
    });
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Case Crackers"), provenance: "live" }).content;
    expect(c.worthDiscussing.openQuestions[0]).toBe("Is case packing done by hand today?");
    expect(c.worthDiscussing.openQuestions).toContain("How many cases go out on a typical production day?");
    expect(c.talkTrack.question).toBe("Once the crackers are packed, how do they get into shipping cases?");
    expect(c.talkTrack.unconfirmedNote).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Pilot review finding 13: a confirmed related format never stands in for an unconfirmed case step             */
/* ------------------------------------------------------------------ */

describe("buildBrief — open questions pass the presupposition guard when only a related pack format is confirmed", () => {
  /** Every open question against what the site confirms (acceptedFacilityTags), as the QA7 invariant checks it. */
  function expectGuarded(db: DB, fac: string, c: BriefContent): string[] {
    const confirmed = acceptedFacilityTags(db, fac).map((t) => t.value);
    for (const q of c.worthDiscussing.openQuestions) expect(unsupportedPresuppositions(q, confirmed), q).toEqual([]);
    return confirmed;
  }

  it("confirmed folding cartons: no 'into cases' handling question and no 'cases' volume question", () => {
    const db = tmpDb();
    const p = plant(db, "carton-crackers", {
      city: "Reno",
      street: "2 Carton Way",
      tags: [
        ["product", "crackers", "published", "Our Reno plant bakes crackers."],
        ["pack_format", "cartons", "published", "Crackers are packed in folding cartons at the Reno plant."],
      ],
    });
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Carton Crackers"), provenance: "live" }).content;
    expect(expectGuarded(db, p.fac, c)).toContain("cartons");
    expect(c.worthDiscussing.openQuestions[0]).toBe("How do cartons get filled today — by hand or on a machine?");
    expect(c.worthDiscussing.openQuestions).toContain("How much finished product goes out on a typical production day?");
    expect(c.worthDiscussing.openQuestions.join(" ")).not.toMatch(/\bcases\b/);
  });

  it("confirmed sealed retail packs at a deli plant: the handling question names only the confirmed format", () => {
    const db = tmpDb();
    const p = plant(db, "harbor-deli", {
      city: "Fairfield",
      street: "3 Deli Way",
      tags: [["pack_format", "sealed retail packs", "published", "Deli meats leave the Fairfield plant in vacuum packed retail packs."]],
    });
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Harbor Deli"), provenance: "live" }).content;
    expect(expectGuarded(db, p.fac, c)).toContain("sealed retail packs");
    expect(c.worthDiscussing.openQuestions[0]).toBe("How do sealed retail packs get filled today — by hand or on a machine?");
    expect(c.worthDiscussing.openQuestions.join(" ")).not.toMatch(/\bcases\b/);
  });

  it("confirmed cartoning: the flow line names cartons, never shipping cases", () => {
    const db = tmpDb();
    const p = plant(db, "carton-cookies", {
      city: "Reno",
      street: "4 Carton Way",
      tags: [
        ["product", "cookies", "published", "Our Reno plant bakes cookies."],
        ["work_step", "cartoning", "published", "Cookies run through a cartoner at the end of the line."],
      ],
    });
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Carton Cookies"), provenance: "live" }).content;
    expect(expectGuarded(db, p.fac, c)).toContain("cartoning");
    expect(c.worthDiscussing.openQuestions[0]).toBe("Is cartoning done by hand today?");
    expect(c.worthDiscussing.openQuestions).toContain("How much finished product goes out on a typical production day?");
    expect(c.worthDiscussing.workSteps.map((w) => w.text)).toContain("Cookies → cartons");
    expect(c.worthDiscussing.workSteps.map((w) => w.text).join(" ")).not.toMatch(/shipping cases/);
  });

  /**
   * Stricter than the guard's yes/no allowance: a "…done by hand today?" question presupposes the step happens here,
   * so every step it names must be confirmed. Prefixing "How " turns off the one-unconfirmed-term yes/no exemption.
   */
  function expectHandlingConfirmed(c: BriefContent, confirmed: string[]): void {
    for (const q of c.worthDiscussing.openQuestions.filter((x) => /by hand today\?$/.test(x))) {
      expect(unsupportedPresuppositions(`How ${q}`, confirmed), q).toEqual([]);
    }
  }

  it("confirmed open-case (piece) picking at a fulfillment center never stands in for an unconfirmed case-packing step", () => {
    const db = tmpDb();
    const p = plant(db, "piece-pick-snacks", {
      city: "Newark",
      street: "5 Pick Way",
      type: "fulfillment_center",
      tags: [
        ["product", "snacks", "published", "Our Newark center ships snacks."],
        ["work_step", "open-case picking", "published", "Our Newark center offers piece picking for snacks."],
      ],
    });
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Piece Pick Snacks"), provenance: "live" }).content;
    const confirmed = expectGuarded(db, p.fac, c);
    expect(confirmed).toEqual(expect.arrayContaining(["snacks", "open-case picking"]));
    expectHandlingConfirmed(c, confirmed);
    expect(c.worthDiscussing.openQuestions.join(" ")).not.toMatch(/case packing|\bcases\b/);
    expect(c.worthDiscussing.openQuestions).toContain("Is packing for snacks done by hand today?");
    // No flow line into a picking "container" ("Snacks → open-case picking" / "→ shipping cases").
    expect(c.worthDiscussing.workSteps.map((w) => w.text).join(" ")).not.toMatch(/→/);
  });

  it("confirmed open-case picking at a plant: no 'Is case packing done by hand today?' and no flow line", () => {
    const db = tmpDb();
    const p = plant(db, "piece-pick-plant", {
      city: "Newark",
      street: "6 Pick Way",
      tags: [
        ["product", "crackers", "published", "Our Newark plant bakes crackers."],
        ["work_step", "open-case picking", "published", "Our Newark plant offers piece picking."],
      ],
    });
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Piece Pick Plant"), provenance: "live" }).content;
    const confirmed = expectGuarded(db, p.fac, c);
    expect(confirmed).toEqual(expect.arrayContaining(["crackers", "open-case picking"]));
    expectHandlingConfirmed(c, confirmed);
    expect(c.worthDiscussing.openQuestions).not.toContain("Is case packing done by hand today?");
    expect(c.worthDiscussing.openQuestions.join(" ")).not.toMatch(/case packing|\bcases\b/);
    expect(c.worthDiscussing.openQuestions).toContain("Is packing for crackers done by hand today?");
    expect(c.worthDiscussing.openQuestions).toContain("How much finished product goes out on a typical production day?");
    expect(c.worthDiscussing.workSteps.map((w) => w.text).join(" ")).not.toMatch(/→/);
  });

  it("positive control: confirmed shipping cases + crackers still ask about case packing by hand and show the flow line", () => {
    const db = tmpDb();
    const p = plant(db, "case-crackers", {
      city: "Reno",
      street: "7 Case Way",
      tags: [
        ["product", "crackers", "published", "Our Reno plant bakes crackers."],
        ["pack_format", "shipping cases", "published", "Crackers leave the Reno plant in corrugated cases."],
      ],
    });
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: p.org, facilityId: p.fac, input: input("Case Crackers"), provenance: "live" }).content;
    const confirmed = expectGuarded(db, p.fac, c);
    expect(confirmed).toContain("shipping cases");
    expectHandlingConfirmed(c, confirmed);
    expect(c.worthDiscussing.openQuestions[0]).toBe("Is case packing done by hand today?");
    expect(c.worthDiscussing.openQuestions).toContain("How many cases go out on a typical production day?");
    expect(c.worthDiscussing.workSteps.map((w) => w.text)).toContain("Crackers → shipping cases");
  });

  it("volume question: cases or kits only when the guard finds them confirmed", () => {
    expect(volumeQuestion(false, ["cartons"])).toBe("How much finished product goes out on a typical production day?");
    expect(volumeQuestion(false, ["cartoning"])).toBe("How much finished product goes out on a typical production day?");
    expect(volumeQuestion(false, ["case packing"])).toBe("How many cases go out on a typical production day?");
    expect(volumeQuestion(false, ["shipping cases"])).toBe("How many cases go out on a typical production day?");
    expect(volumeQuestion(true, ["kitting"])).toBe("How many orders or kits go out on a typical day?");
    expect(volumeQuestion(true, ["variety packs"])).toBe("How many orders go out on a typical day?");
    expect(volumeQuestion(true, [])).toBe("How many orders go out on a typical day?");
  });
});

describe("buildBrief — unresolved site", () => {
  it("asks who operates the location first, keeps the corporate route for that question, and states the key unknown", () => {
    const db = tmpDb();
    const { ref } = pantryWorld(db);
    revalidateEvidence(db, { now: new Date(NOW) });
    const c = buildBrief(db, { orgId: ref.org, facilityId: ref.fac, input: input("Example Pantry", { operatingQuestion: "Who oversees packing when the same assortment runs for several customers?" }), provenance: "live" }).content;
    expect(c.talkTrack.siteVerified).toBe(false);
    expect(c.talkTrack.switchboardOpener).toBe(
      "Hi, this is Nick with Formic. I saw Newark listed as a shipping point for Example Pantry. Does your team operate a site there, and who could confirm what work happens there?",
    );
    expect(c.talkTrack.verifyQuestion).toBe("Does your team operate a site in Newark, and who could confirm what work happens there?");
    // The hint presupposes variety packs, which the site does not confirm: it is not a follow-up (C3).
    expect(c.talkTrack.followUps).toEqual(["Who would know what work happens at that site day to day?"]);
    expect(c.talkTrack.unconfirmedNote).toBe("Packing method unconfirmed");
    expect(c.nextStep).toBe("Call the corporate office (516) 555-0100 and ask who operates the Newark shipping point.");
    expect(c.keyUnknown).toBe("Site unconfirmed: what happens at Newark, CA and who operates it is not verified by a source.");
    // The client example never becomes the company's product; customer descriptors read as "handles", not "makes".
    expect(c.site.whatHappensHere.text).toMatch(/^Unconfirmed site — company handles gift sets \(not confirmed at this site\)/);
    expect(JSON.stringify(c)).not.toMatch(/chocolate/i);
    expect(c.peers).toEqual([]);
  });

  it("a facility whose identity is under review gets the address question; positive control without review", () => {
    const db = tmpDb();
    const { ref } = crackerWorld(db);
    revalidateEvidence(db, { now: new Date(NOW) });
    db.prepare(`UPDATE facilities SET review_status = 'needs_review', review_reasons_json = ?, suggested_name = 'Example Cracker Co' WHERE id = ?`).run(
      JSON.stringify([{ code: "operator_conflict", text: "Another source names a different employer at this address" }]),
      ref.fac,
    );
    const c = buildBrief(db, { orgId: ref.org, facilityId: ref.fac, input: input("Example Crackers"), provenance: "live" }).content;
    expect(c.talkTrack.siteVerified).toBe(false);
    expect(c.talkTrack.switchboardOpener).toBe(
      "Hi, this is Nick with Formic. I saw 100 Cracker Way in Reno listed for Example Crackers. Does your team operate that site, and who could confirm what work happens there?",
    );
    expect(c.keyUnknown).toBe("Site needs review: Another source names a different employer at this address.");
    expect(heldSiteQuestion(db, ref.fac)).toBe("Is this Example Cracker Co at 100 Cracker Way in Reno?");
    db.prepare(`UPDATE facilities SET review_status = 'eligible' WHERE id = ?`).run(ref.fac);
    expect(heldSiteQuestion(db, ref.fac)).toBeNull();
    expect(acceptedFacilityTags(db, ref.fac).map((t) => t.value)).toEqual(["crackers"]);
  });
});

/* ------------------------------------------------------------------ */
/* rebuildBriefs                                                       */
/* ------------------------------------------------------------------ */

function insertBrief(db: DB, id: string, orgId: string, facilityId: string | null, content: unknown = {}): void {
  db.prepare(
    `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
     VALUES (?, NULL, ?, ?, 'Example', 'ready', 'live', '2026-11-01T00:00:00.000Z', ?, ?, ?)`,
  ).run(id, orgId, facilityId, JSON.stringify(content), NOW, NOW);
}
const briefRow = (db: DB, id: string) =>
  db.prepare(`SELECT as_of, content_json, key_unknown, strongest_evidence_id, updated_at FROM briefs WHERE id = ?`).get(id) as {
    as_of: string;
    content_json: string;
    key_unknown: string | null;
    strongest_evidence_id: string | null;
    updated_at: string;
  };

describe("rebuildBriefs", () => {
  it("rebuilds from current evidence with the same as_of, logs the previous content, and a second run is a no-op", () => {
    const db = tmpDb();
    const { ref } = crackerWorld(db);
    const stale = { headline: "Stale", talkTrack: { switchboardOpener: "Who oversees packaging at the Reno plant? Seafood!" } };
    insertBrief(db, "brief_a", ref.org, ref.fac, stale);
    revalidateEvidence(db, { now: new Date(NOW) });
    expect(rebuildBriefs(db, { now: new Date(NOW) })).toBe(1);
    const row = briefRow(db, "brief_a");
    const c = JSON.parse(row.content_json) as BriefContent;
    expect(row.as_of).toBe("2026-11-01T00:00:00.000Z");
    expect(row.updated_at).toBe(NOW);
    expect(c.talkTrack.siteVerified).toBe(true);
    expect(row.key_unknown).toBe(c.keyUnknown);
    const log = db.prepare(`SELECT action, detail_json FROM audit_log WHERE entity_type = 'brief' AND entity_id = 'brief_a'`).all() as { action: string; detail_json: string }[];
    expect(log).toHaveLength(1);
    expect(log[0].action).toBe("credibility_rebuild");
    expect(JSON.parse(log[0].detail_json).previous).toEqual(stale);
    expect(rebuildBriefs(db, { now: new Date(NOW) })).toBe(0);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE entity_id = 'brief_a'`).get()).toEqual({ n: 1 });
  });

  it("is scope-aware: briefIds and facilityIds limit what is rebuilt", () => {
    const db = tmpDb();
    const { ref, bakery } = crackerWorld(db);
    insertBrief(db, "brief_a", ref.org, ref.fac);
    insertBrief(db, "brief_b", bakery.org, bakery.fac);
    expect(rebuildBriefs(db, { briefIds: ["brief_b"], now: new Date(NOW) })).toBe(1);
    expect(briefRow(db, "brief_a").content_json).toBe("{}");
    expect(rebuildBriefs(db, { facilityIds: [ref.fac], now: new Date(NOW) })).toBe(1);
    expect(briefRow(db, "brief_a").content_json).not.toBe("{}");
    expect(rebuildBriefs(db, { now: new Date(NOW) })).toBe(0);
  });

  it("rep decisions win: confirming weak evidence makes it a fact in the rebuilt brief", () => {
    const db = tmpDb();
    const { ref } = crackerWorld(db);
    insertBrief(db, "brief_a", ref.org, ref.fac);
    revalidateEvidence(db, { now: new Date(NOW) });
    rebuildBriefs(db, { now: new Date(NOW) });
    const before = JSON.parse(briefRow(db, "brief_a").content_json) as BriefContent;
    expect(before.worthDiscussing.tags).toContainEqual({ kind: "product", value: "snacks", status: "hypothesis" });
    const snackEv = db.prepare(`SELECT id FROM evidence WHERE subject_id = ? AND field = 'product' AND value = 'snacks'`).get(ref.fac) as { id: string };
    db.prepare(`INSERT INTO review_decisions (id, subject_type, subject_key, decision, decided_at) VALUES ('rd_snack', 'evidence', ?, 'confirm', ?)`).run(snackEv.id, NOW);
    expect(revalidateEvidence(db, { now: new Date(NOW) })).toBe(1);
    expect(rebuildBriefs(db, { now: new Date(NOW) })).toBe(1);
    const after = JSON.parse(briefRow(db, "brief_a").content_json) as BriefContent;
    expect(after.worthDiscussing.tags).toContainEqual({ kind: "product", value: "snacks", status: "published" });
    // (A product word that is also in the company's own name is listed last.)
    expect(after.site.whatHappensHere.text).toBe("Production plant — snacks and crackers");
  });

  it("uses the configured SDR name deterministically", () => {
    process.env.SDR_NAME = "Dana";
    resetProviderCache();
    const db = tmpDb();
    const { ref } = crackerWorld(db);
    insertBrief(db, "brief_a", ref.org, ref.fac);
    rebuildBriefs(db, { now: new Date(NOW) });
    expect((JSON.parse(briefRow(db, "brief_a").content_json) as BriefContent).talkTrack.switchboardOpener).toBe(
      "Hi, this is Dana with Formic. I'm trying to reach whoever oversees packing at the Reno site. Are you the right person?",
    );
    expect(rebuildBriefs(db, { now: new Date(NOW) })).toBe(0);
  });
});
