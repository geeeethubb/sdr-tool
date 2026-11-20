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
import { buildBrief, handlingQuestion, siteStepQuestion } from "@/lib/research/brief";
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

  it("an unresolved site: the opener verifies the site; the operating question moves to the follow-ups", () => {
    const t = buildTalkTrack({ sdrName: "Nick", city: "Newark", facilityType: "unconfirmed", operatingQuestion: "Who oversees packing for variety packs?", site });
    expect(t.switchboardOpener).toBe(
      "Hi, this is Nick with Formic. I saw Newark listed as a shipping point for Example Pantry. Does your team operate a site there, and who could confirm what work happens there?",
    );
    expect(t.switchboardOpener).not.toMatch(/oversees packaging/);
    expect(t.siteVerified).toBe(false);
    expect(t.verifyQuestion).toBe(site.question);
    expect(t.question).toBe(site.question);
    expect(t.followUps[0]).toBe("Who oversees packing for variety packs?");
    expect(t.voicemail).toContain("confirm who operates the Newark location");
  });

  it("positive control: a verified site keeps the packaging opener and the operating question", () => {
    const t = buildTalkTrack({ sdrName: "Nick", city: "Reno", facilityType: "production_plant", operatingQuestion: "Who owns the handoff to shipping cases?", site: { ...site, verified: true } });
    expect(t.switchboardOpener).toBe("Hi, this is Nick with Formic. Who oversees packaging at the Reno plant?");
    expect(t.question).toBe("Who owns the handoff to shipping cases?");
    expect(t.siteVerified).toBeUndefined();
    expect(buildTalkTrack({ sdrName: "Nick", city: "Reno", facilityType: "production_plant" }).switchboardOpener).toBe(
      "Hi, this is Nick with Formic. Who oversees packaging at the Reno plant?",
    );
  });

  it("an identity under review asks who is at the address, never a packing question", () => {
    expect(identityQuestion({ suggestedName: "Example Cookie Factory", street: "221 Main St", city: "Oakland" })).toBe("Is this Example Cookie Factory at 221 Main St in Oakland?");
    expect(identityQuestion({ street: "530 Dock St", city: "Oakland" })).toBe("Who operates the site at 530 Dock St in Oakland, and what work happens there?");
    expect(identityQuestion({ city: "Newark" })).toBe("Who operates the Newark location, and what work happens there?");
  });

  it("verb agreement: plural products 'come off the line', mass nouns 'comes' (no 'the chocolate come off the line')", () => {
    const q = (products: string[]) => buildTalkTrack({ sdrName: "Nick", city: "Berkeley", facilityType: "production_plant", products }).question;
    expect(q(["crackers"])).toBe("Once the crackers come off the line, how do they get into shipping cases?");
    expect(q(["chocolate"])).toBe("Once the chocolate comes off the line, how does it get into shipping cases?");
    expect(q(["hummus"])).toBe("Once the hummus comes off the line, how does it get into shipping cases?");
    expect(q(["baked goods"])).toBe("Once the baked goods come off the line, how do they get into shipping cases?");
    const packed = (products: string[]) =>
      buildTalkTrack({ sdrName: "Nick", city: "Berkeley", facilityType: "production_plant", products, workSteps: ["case packing"] }).question;
    expect(packed(["crackers"])).toBe("Once the crackers are packed, how do they get into shipping cases?");
    expect(packed(["coffee"])).toBe("Once the coffee is packed, how does it get into shipping cases?");
  });

  it("grammatical questions for work steps and pack formats", () => {
    expect(handlingQuestion({ kind: "pack_format", value: "sealed retail packs" })).toBe("How do sealed retail packs get filled and into cases today — by hand or on a machine?");
    expect(handlingQuestion({ kind: "work_step", value: "case packing" })).toBe("Is case packing done by hand today?");
    expect(siteStepQuestion({ kind: "pack_format", value: "bags" })).toBe("Are products packed in bags at this site?");
    expect(siteStepQuestion({ kind: "work_step", value: "bagging" })).toBe("Is bagging done at this site?");
    // A value the taxonomy only knows as a pack format reads as one even when stored as a work step.
    expect(siteStepQuestion({ kind: "work_step", value: "variety packs" })).toBe("Are products packed in variety packs at this site?");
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
    expect(c.talkTrack.switchboardOpener).toBe("Hi, this is Nick with Formic. Who oversees packaging at the Reno plant?");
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
    expect(c.talkTrack.followUps[0]).toBe("Who oversees packing when the same assortment runs for several customers?");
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
    expect((JSON.parse(briefRow(db, "brief_a").content_json) as BriefContent).talkTrack.switchboardOpener).toBe("Hi, this is Dana with Formic. Who oversees packaging at the Reno plant?");
    expect(rebuildBriefs(db, { now: new Date(NOW) })).toBe(0);
  });
});
