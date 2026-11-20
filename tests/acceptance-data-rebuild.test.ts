/**
 * The rules-v3 rebuild on a COPY of the real workspace (docs/pilot/IMPLEMENTATION_PLAN.md QA7, lead answer G6).
 *
 * Source: test-results/pilot-baseline/workspace-copy.sqlite (a v2 snapshot of the rep's workspace, gitignored). The
 * suite SKIPS with a clear message when that file is absent; the gate runs it with the file present. The file itself is
 * never opened: it is copied byte-for-byte into the OS temp directory, every database call runs on the copy, and the
 * source's SHA-256 is checked unchanged afterwards. ./data is never read or written.
 *
 * After the real startup path (ensureWorkspace → corpus reload → revalidateIfOutdated) on the copy:
 *  - evidence, facilities, campaign members, call activities, review decisions and rep corrections keep their counts;
 *  - the sets of brief ids and saved-search ids are unchanged;
 *  - credibility_rebuild audit rows exist for the briefs and the rules version is 3;
 *  - a second bootstrap is a no-op (a full revalidation then changes nothing);
 *  - no stored brief question and no stored next action presupposes an unconfirmed step or uses the old format.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/lib/db";
import { ensureWorkspace } from "@/lib/batch/bootstrap";
import { getSetting } from "@/lib/repo";
import { CREDIBILITY_RULES_VERSION, RULES_VERSION_SETTING, revalidateWorkspace } from "@/lib/review/revalidate";
import type { BriefContent } from "@/lib/types";
import { expectCallsStartUnion, expectNoPresuppositions, presupposes } from "./helpers/pilot";

const SOURCE = path.resolve(__dirname, "..", "test-results", "pilot-baseline", "workspace-copy.sqlite");
const PRESENT = fs.existsSync(SOURCE);
if (!PRESENT) {
  console.warn(
    `[acceptance-data-rebuild] SKIPPED: ${path.relative(process.cwd(), SOURCE)} is absent. ` +
      "The pilot gate requires it (copy of the workspace snapshot, see docs/pilot/analysis/baseline.md).",
  );
}

const NOW = new Date();
const sha256 = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex").toUpperCase();
const count = (db: DB, sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const ids = (db: DB, sql: string) => (db.prepare(sql).all() as { id: string }[]).map((r) => r.id).sort();

/** Rep-entered data: contacts and routes from calls or manual corrections, renames and other rep review decisions. */
function repCorrections(db: DB) {
  return {
    contacts: count(db, `SELECT COUNT(*) n FROM contacts WHERE provenance IN ('call','manual')`),
    routes: count(db, `SELECT COUNT(*) n FROM contact_routes WHERE provenance IN ('call','manual')`),
    phones: count(db, `SELECT COUNT(*) n FROM phone_numbers WHERE provenance IN ('call','manual')`),
    decisions: count(db, `SELECT COUNT(*) n FROM review_decisions`),
    displayNames: count(db, `SELECT COUNT(*) n FROM facilities WHERE display_name IS NOT NULL`),
  };
}

function state(db: DB) {
  return {
    counts: {
      // Stored research questions are excluded: the corpus change adds the reworded questions as NEW rows (BC3; old
      // rows are kept), checked separately below.
      evidence: count(db, `SELECT COUNT(*) n FROM evidence WHERE field != 'question'`),
      facilities: count(db, `SELECT COUNT(*) n FROM facilities`),
      campaign_members: count(db, `SELECT COUNT(*) n FROM campaign_members`),
      call_activities: count(db, `SELECT COUNT(*) n FROM call_activities`),
      review_decisions: count(db, `SELECT COUNT(*) n FROM review_decisions`),
    },
    rep: repCorrections(db),
    briefIds: ids(db, `SELECT id FROM briefs`),
    searchIds: ids(db, `SELECT id FROM saved_searches`),
    evidenceRows: db.prepare(`SELECT id, subject_type, subject_id, field, value, quote, source_id FROM evidence ORDER BY id`).all(),
  };
}

/** The pilot next-action format (callprep.nextActionLine, or the no-route / verify-site texts) with no phone number. */
const NEXT_ACTION =
  /^(?:Verify who operates .+ before calling — )?(?:(?:Company line|Corporate office|Site switchboard|Direct line|Referral) · .+|(?:Email|Web contact form) only(?: · .+)?|Find a phone route — \S+ contact page|Research the packaging lead)$/;
const PHONE = /\(\d{3}\) \d{3}-\d{4}|\b\d{3}[-.]\d{3}[-.]\d{4}\b/;

let dir = "";
let file = "";
let db: DB;
let sourceHash = "";
let before: ReturnType<typeof state>;
let rebuildRowsBefore = 0;

describe.skipIf(!PRESENT)("rules-v3 rebuild on a temp copy of the workspace snapshot", () => {
  beforeAll(() => {
    sourceHash = sha256(SOURCE);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "sdr-pilot-rebuild-"));
    file = path.join(dir, "workspace.sqlite");
    // Never the source or ./data: the copy lives in the OS temp directory.
    if (!path.resolve(file).startsWith(path.resolve(os.tmpdir()))) throw new Error("the rebuild check runs only on a temp copy");
    fs.copyFileSync(SOURCE, file);
    db = openDb(file);
    expect(getSetting(db, RULES_VERSION_SETTING, null), "the snapshot is a rules-v2 workspace").toBe(2);
    before = state(db);
    rebuildRowsBefore = count(db, `SELECT COUNT(*) n FROM audit_log WHERE action = 'credibility_rebuild'`);
    ensureWorkspace(db);
  }, 120_000);

  afterAll(() => {
    try {
      db?.close();
    } catch {
      /* closed */
    }
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("records rules version 3 and audits the brief rebuild", () => {
    expect(CREDIBILITY_RULES_VERSION).toBe(3);
    expect(getSetting(db, RULES_VERSION_SETTING, null)).toBe(3);
    const rebuilt = count(db, `SELECT COUNT(*) n FROM audit_log WHERE action = 'credibility_rebuild'`);
    expect(rebuilt, "new credibility_rebuild audit rows").toBeGreaterThan(rebuildRowsBefore);
    expect(count(db, `SELECT COUNT(DISTINCT entity_id) n FROM audit_log WHERE action = 'credibility_rebuild' AND entity_type = 'brief'`)).toBeGreaterThan(0);
  });

  it("keeps counts, rep corrections, brief ids, saved-search ids and every evidence row", () => {
    const after = state(db);
    expect(after.counts).toEqual(before.counts);
    expect(after.rep).toEqual(before.rep);
    expect(after.briefIds).toEqual(before.briefIds);
    expect(after.searchIds).toEqual(before.searchIds);
    // Every evidence row is kept byte-identical; the only new rows are the corpus's reworded research questions.
    const beforeIds = new Set((before.evidenceRows as { id: string }[]).map((r) => r.id));
    expect((after.evidenceRows as { id: string }[]).filter((r) => beforeIds.has(r.id))).toEqual(before.evidenceRows);
    const added = (after.evidenceRows as { id: string; field: string; source_id: string | null }[]).filter((r) => !beforeIds.has(r.id));
    expect(added.every((r) => r.field === "question" && r.source_id === null), JSON.stringify(added)).toBe(true);
  });

  it("a second bootstrap changes nothing (a full revalidation then reports total 0)", () => {
    const snap = state(db);
    ensureWorkspace(db);
    expect(state(db)).toEqual(snap);
    expect(revalidateWorkspace(db, new Date()).total).toBe(0);
  });

  it("no stored brief question presupposes an unconfirmed step", () => {
    const briefs = db.prepare(`SELECT id, content_json FROM briefs`).all() as { id: string; content_json: string }[];
    expect(briefs.length).toBeGreaterThan(0);
    const hits: string[] = [];
    for (const b of briefs) {
      const c = JSON.parse(b.content_json) as BriefContent;
      const fid = c.site?.facilityId;
      if (!fid) continue;
      const texts = [c.talkTrack?.question, ...(c.talkTrack?.followUps ?? []), ...(c.worthDiscussing?.openQuestions ?? [])];
      for (const t of texts) if (t && presupposes(db, fid, t).length) hits.push(`${b.id}: ${t}`);
    }
    expect(hits).toEqual([]);
  });

  it("every stored next action uses the pilot format and carries no phone number", () => {
    const rows = db.prepare(`SELECT id, next_action FROM search_results WHERE next_action IS NOT NULL`).all() as { id: string; next_action: string }[];
    expect(rows.length).toBeGreaterThan(0);
    const bad = rows.filter((r) => !NEXT_ACTION.test(r.next_action) || PHONE.test(r.next_action)).map((r) => `${r.id}: ${r.next_action}`);
    expect(bad).toEqual([]);
  });

  it("the read paths presuppose nothing and Calls start counts the union (on the rebuilt copy)", () => {
    expectNoPresuppositions(db, NOW);
    expectCallsStartUnion(db, NOW);
  });

  it("the source snapshot is unchanged", () => {
    expect(sha256(SOURCE)).toBe(sourceHash);
  });
});
