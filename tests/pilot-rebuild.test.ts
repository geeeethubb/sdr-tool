/**
 * Rules-v3 rebuild of stored content (docs/pilot/IMPLEMENTATION_PLAN.md decisions 6–7, BC5; assessment C5, C10, B27).
 *
 * A workspace saved by the previous build holds a brief whose talk track asks a question that presupposes a step the
 * site never confirmed ("How are bagged loaves grouped into wholesale orders?") and an opener with the rep name that
 * was configured then, a stored research question with the same wording, and next actions in the old
 * "<route> <number> · <date> — ask for …" form. The next start (ensureWorkspace) must rebuild that content through the
 * guarded path, with the CURRENT configured rep name, while keeping ids, evidence, review decisions, campaign members
 * and history; the rebuild is audited with the previous content and a second pass changes nothing.
 *
 * Temp databases only (never ./data). The rep names are invented.
 */
import { afterEach, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { getSavedCorpusIndex, SAVED_CORPUS_HASH_KEY } from "@/lib/saved/load";
import { getSetting, setSetting } from "@/lib/repo";
import { CREDIBILITY_RULES_VERSION, RULES_VERSION_SETTING, revalidateWorkspace } from "@/lib/review/revalidate";
import { acceptedFacilityTags } from "@/lib/review/content";
import { buildCallPrep } from "@/lib/calls/prep";
import { unsupportedPresuppositions } from "@/lib/questions";
import { resetProviderCache } from "@/lib/research/providers";
import type { BriefContent } from "@/lib/types";

const OLD_QUESTION = "How are bagged loaves grouped into wholesale orders?";
const OLD_REP = "Rowan";
const NEW_REP = "Dana";

function tmpDb(): DB {
  return openDb(path.join(os.tmpdir(), `sdr-test-${crypto.randomUUID()}.sqlite`));
}

afterEach(() => {
  delete process.env.SDR_NAME;
  resetProviderCache();
});

function facilityIdByKey(db: DB, key: string): string {
  const id = getSavedCorpusIndex(db)?.facilities[key];
  if (!id) throw new Error(`no facility for ${key}`);
  return id;
}

/** The previous build's brief content for a bakery site: presupposing question, old rep name in every opener. */
function legacyContent(facilityId: string): BriefContent {
  return {
    headline: "Alameda bread plant",
    site: {
      facilityId,
      whatHappensHere: { text: "Production plant — bread", status: "published", evidenceIds: [] },
      facilityType: "production_plant",
      address: null,
      territoryLabel: "Inside the territory",
    },
    companies: {
      brand: { orgId: null, name: null },
      operator: { orgId: null, name: null },
      parent: { orgId: null, name: null },
      relationshipNotes: [],
    },
    worthDiscussing: { tags: [], workSteps: [], openQuestions: ["Is bagging done by hand today?"] },
    whoKnowsTheWork: { targetRoles: ["Packaging manager"], contacts: [], bestRoute: null, emailFallback: null },
    talkTrack: {
      switchboardOpener: `Hi, this is ${OLD_REP} with Formic. Who oversees packaging at the Alameda plant?`,
      operatorOpener: `Hi, this is ${OLD_REP} with Formic — quick question about the Alameda plant. ${OLD_QUESTION}`,
      followUps: ["Is that step done by hand today, or is there equipment on it?"],
      voicemail: `Hi, this is ${OLD_REP} with Formic. I'm trying to reach whoever handles packaging at the Alameda plant.`,
      question: OLD_QUESTION,
      siteVerified: true,
      verifyQuestion: null,
    },
    formic: { customerReferences: [], publicDeployments: [], possibleIntroductions: [] },
    peers: [],
    strongestEvidence: null,
    keyUnknown: "Packaging step unconfirmed.",
    nextStep: `Call the company line and ask: “${OLD_QUESTION}”`,
  } as unknown as BriefContent;
}

interface Seeded {
  db: DB;
  fire: string;
  briefId: string;
  evidenceBefore: { id: string; value: string | null; quote: string | null; status: string }[];
  membersBefore: unknown[];
  decisionsBefore: unknown[];
}

/** A workspace as the previous build left it (rules version 2, the previous corpus), with one legacy brief. */
function seedLegacy(): Seeded {
  process.env.SDR_NAME = OLD_REP;
  resetProviderCache();
  const db = tmpDb();
  ensureWorkspace(db);
  const fire = facilityIdByKey(db, "firebrand_alameda");
  const org = (db.prepare(`SELECT operator_org_id AS id FROM facilities WHERE id = ?`).get(fire) as { id: string }).id;
  const src = (db.prepare(`SELECT source_id FROM evidence WHERE subject_id = ? AND source_id IS NOT NULL LIMIT 1`).get(fire) as { source_id: string }).source_id;
  const now = "2026-11-18T18:00:00.000Z";
  // The previous corpus's question, stored as a research note cited to a source (as the old loader did).
  db.prepare(
    `INSERT INTO evidence (id, dedupe_key, subject_type, subject_id, field, claim, value, status, quote, source_id, observed_at, provenance, created_at)
     VALUES ('ev_legacy_q', 'legacy-q', 'facility', ?, 'question', ?, ?, 'hypothesis', NULL, ?, '2022-09-20', 'saved', ?)`,
  ).run(fire, OLD_QUESTION, OLD_QUESTION, src, now);
  // The previous corpus did not have the fixed question yet: drop the row this build's loader just added, so the
  // reload below adds it the way an upgraded workspace gets it.
  db.prepare(`DELETE FROM evidence WHERE subject_id = ? AND field = 'question' AND id != 'ev_legacy_q'`).run(fire);
  db.prepare(
    `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
     VALUES ('brief_legacy', NULL, ?, ?, 'Example bakery', 'ready', 'saved', '2026-11-18T00:00:00.000Z', ?, ?, ?)`,
  ).run(org, fire, JSON.stringify(legacyContent(fire)), now, now);
  // The old stored next-action form on the saved-records list, with the number inside the text.
  db.prepare(`UPDATE search_results SET next_action = 'Company line (510) 868-0142 · page date unknown, retrieved Nov 18, 2026 — ask for the production / packing manager' WHERE facility_id = ?`).run(fire);
  // Rep work that must survive: a campaign member and a review decision.
  db.prepare(`INSERT INTO campaigns (id, name, status, created_at, updated_at) VALUES ('camp_1', 'Bakeries', 'active', ?, ?)`).run(now, now);
  db.prepare(`INSERT INTO campaign_members (id, campaign_id, facility_id, position, status, added_at) VALUES ('cm_1', 'camp_1', ?, 1, 'active', ?)`).run(fire, now);
  const ev = (db.prepare(`SELECT id FROM evidence WHERE subject_id = ? AND field = 'product' LIMIT 1`).get(fire) as { id: string }).id;
  db.prepare(`INSERT INTO review_decisions (id, subject_type, subject_key, decision, decided_at) VALUES ('rd_1', 'evidence', ?, 'confirm', ?)`).run(ev, now);
  // As the previous build left it: rules version 2 and the previous corpus hash.
  setSetting(db, RULES_VERSION_SETTING, 2);
  setSetting(db, SAVED_CORPUS_HASH_KEY, "previous-corpus-hash");
  return {
    db,
    fire,
    briefId: "brief_legacy",
    evidenceBefore: db.prepare(`SELECT id, value, quote, status FROM evidence ORDER BY id`).all() as Seeded["evidenceBefore"],
    membersBefore: db.prepare(`SELECT * FROM campaign_members ORDER BY id`).all(),
    decisionsBefore: db.prepare(`SELECT * FROM review_decisions ORDER BY id`).all(),
  };
}

describe("rules v3 rebuild of previously saved scripts (BC5)", () => {
  it("rewrites the stored brief through the guarded path with the current rep name; ids, evidence and rep work are kept", () => {
    const s = seedLegacy();
    const { db, fire } = s;
    process.env.SDR_NAME = NEW_REP;
    resetProviderCache();

    ensureWorkspace(db);

    expect(getSetting(db, RULES_VERSION_SETTING, null)).toBe(CREDIBILITY_RULES_VERSION);
    expect(CREDIBILITY_RULES_VERSION).toBe(3);
    const row = db.prepare(`SELECT id, content_json, as_of FROM briefs WHERE id = ?`).get(s.briefId) as { id: string; content_json: string; as_of: string };
    expect(row.id).toBe(s.briefId);
    expect(row.as_of).toBe("2026-11-18T00:00:00.000Z");
    const c = JSON.parse(row.content_json) as BriefContent;
    const confirmed = acceptedFacilityTags(db, fire).map((t) => t.value.toLowerCase());
    expect(confirmed).not.toContain("bagging");

    // The guarded question: the fixed corpus question (newest research note), never the stored presupposing one.
    expect(c.talkTrack.question).toBe("How do finished loaves get packed for wholesale orders today?");
    expect(c.talkTrack.question).not.toBe(OLD_QUESTION);
    for (const text of [c.talkTrack.question, c.talkTrack.switchboardOpener, c.talkTrack.operatorOpener, ...c.talkTrack.followUps, c.nextStep]) {
      expect(unsupportedPresuppositions(text, confirmed), text).toEqual([]);
    }
    expect(c.talkTrack.unconfirmedNote).toBe("Packing method unconfirmed");
    // The opener is the Calls wording, with the CURRENT configured rep name; the old name is gone everywhere.
    expect(c.talkTrack.switchboardOpener).toBe(`Hi, this is ${NEW_REP} with Formic. I'm trying to reach whoever oversees packing at the Alameda Point bakery. Are you the right person?`);
    expect(row.content_json).not.toContain(OLD_REP);
    expect(c.worthDiscussing.openQuestions).not.toContain("Is bagging done by hand today?");

    // The rebuild is audited with the previous content.
    const audit = db.prepare(`SELECT detail_json FROM audit_log WHERE entity_type = 'brief' AND entity_id = ? AND action = 'credibility_rebuild'`).all(s.briefId) as { detail_json: string }[];
    expect(audit.length).toBeGreaterThanOrEqual(1);
    expect((JSON.parse(audit[0].detail_json).previous as BriefContent).talkTrack.question).toBe(OLD_QUESTION);

    // Evidence is never edited or deleted (decision 7); the fixed corpus question is a NEW research note.
    const after = new Map((db.prepare(`SELECT id, value, quote, status FROM evidence`).all() as Seeded["evidenceBefore"]).map((e) => [e.id, e]));
    for (const e of s.evidenceBefore) expect(after.get(e.id), e.id).toEqual(e);
    const questions = db.prepare(`SELECT id, value, source_id FROM evidence WHERE subject_id = ? AND field = 'question' ORDER BY observed_at DESC`).all(fire) as {
      id: string;
      value: string;
      source_id: string | null;
    }[];
    expect(questions.map((q) => q.value)).toEqual(["How do finished loaves get packed for wholesale orders today?", OLD_QUESTION]);
    expect(questions[0].source_id).toBeNull();
    expect(questions[1].id).toBe("ev_legacy_q");

    // Rep work stays.
    expect(db.prepare(`SELECT * FROM campaign_members ORDER BY id`).all()).toEqual(s.membersBefore);
    expect(db.prepare(`SELECT * FROM review_decisions ORDER BY id`).all()).toEqual(s.decisionsBefore);

    // The stored next action is the routing instruction with the kind of date, without the number. Who to ask for is
    // the call prep's (the queue's rule): this site has a brief, so its first target role, the same as Calls shows
    // (pilot review finding 14; the record's role-only contact no longer overrides it in the stored text).
    const prep = buildCallPrep(db, fire, { now: new Date("2026-11-20T18:00:00.000Z") })!;
    expect(prep.askFor).toEqual({ text: "the packaging manager", kind: "role" });
    const next = db.prepare(`SELECT next_action FROM search_results WHERE facility_id = ?`).all(fire) as { next_action: string }[];
    expect(next.length).toBeGreaterThan(0);
    for (const n of next) {
      expect(n.next_action).toMatch(/^Company line · Ask for the Alameda Point bakery, then the packaging manager · /);
      expect(n.next_action.startsWith(`${prep.routingInstruction} · `)).toBe(true);
      expect(n.next_action).not.toMatch(/\(\d{3}\)|\d{3}-\d{4}/);
    }

    // Repeatable: a second full pass changes nothing.
    expect(revalidateWorkspace(db, new Date()).total).toBe(0);
  });

  it("a later SDR_NAME change reaches the stored opener only through the next rebuild, never as a literal", () => {
    const s = seedLegacy();
    process.env.SDR_NAME = NEW_REP;
    resetProviderCache();
    ensureWorkspace(s.db);
    const opener = () => (JSON.parse((s.db.prepare(`SELECT content_json FROM briefs WHERE id = ?`).get(s.briefId) as { content_json: string }).content_json) as BriefContent).talkTrack.switchboardOpener;
    expect(opener()).toMatch(new RegExp(`^Hi, this is ${NEW_REP} with Formic\\. `));
    process.env.SDR_NAME = "Avery";
    resetProviderCache();
    revalidateWorkspace(s.db, new Date());
    expect(opener()).toMatch(/^Hi, this is Avery with Formic\. /);
    expect(revalidateWorkspace(s.db, new Date()).total).toBe(0);
  });
});
