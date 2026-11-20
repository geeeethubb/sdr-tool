/**
 * Revalidation cost stays proportional to the change (review brief: a workspace 50x larger; plan decision 3 runs the
 * pass after every research write, decision and call). A synthetic 1,000-facility workspace — invented businesses on
 * *.perf.example domains, in a temp database, never ./data — is revalidated once in full; then a second full run must be a
 * no-op, and the facility-scoped run that follows a call save and a review decision must stay fast.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { DB } from "@/lib/db";

vi.mock("server-only", () => ({}));

import { revalidateWorkspace } from "@/lib/review/revalidate";
import { saveCall } from "@/lib/calls/save";
import { recordReviewDecision } from "@/lib/review/decisions";
import { newId } from "@/lib/util/ids";
import { reviewDb } from "./helpers/review";

const NOW = new Date("2026-11-19T18:00:00.000Z");
const N = 1000;
const CITIES = [
  ["Oakland", "94607"],
  ["Oakland", "94621"],
  ["Berkeley", "94710"],
  ["Emeryville", "94608"],
  ["Alameda", "94501"],
  ["San Leandro", "94577"],
  ["Hayward", "94545"],
  ["Richmond", "94804"],
] as const;
const PRODUCTS = ["crackers", "granola", "coffee", "chocolate", "bread", "sausages", "kombucha", "tortillas"];
const STEPS = ["case packing", "bagging", "bottling", "kitting", "flow wrapping", "palletizing"];

let db: DB;
let cleanup: () => void;
const ids: string[] = [];
const routeOf = new Map<string, string>();

function generate(db: DB) {
  const ts = "2026-11-18T18:00:00.000Z";
  const insOrg = db.prepare(
    `INSERT INTO organizations (id, name, normalized_name, domain, website, provenance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'live', ?, ?)`,
  );
  const insFac = db.prepare(
    `INSERT INTO facilities (id, dedupe_key, name, operator_org_id, address_line, city, state, zip, facility_type, facility_type_status, timezone, website,
       provenance, territory_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'CA', ?, 'production_plant', 'published', 'America/Los_Angeles', ?, 'live', 'inside', ?, ?)`,
  );
  const insSrc = db.prepare(`INSERT INTO sources (id, url, title, domain, provider, provenance, retrieved_at, created_at) VALUES (?, ?, ?, ?, 'fixture', 'live', ?, ?)`);
  const insEv = db.prepare(
    `INSERT INTO evidence (id, dedupe_key, subject_type, subject_id, field, claim, value, status, quote, source_id, observed_at, provenance, run_id, created_at, retrieved_at)
     VALUES (?, ?, 'facility', ?, ?, ?, ?, 'published', ?, ?, ?, 'live', 'run_perf', ?, ?)`,
  );
  const insTag = db.prepare(`INSERT INTO facility_tags (facility_id, kind, value, status, evidence_id, created_at) VALUES (?, ?, ?, 'published', ?, ?)`);
  const insPhone = db.prepare(
    `INSERT INTO phone_numbers (id, e164, display, extension, kind, facility_id, org_id, status, provenance, evidence_id, source_date, created_at, updated_at)
     VALUES (?, ?, ?, '', 'switchboard', ?, ?, 'active', 'live', ?, '2026-11-18', ?, ?)`,
  );
  const insRoute = db.prepare(
    `INSERT INTO contact_routes (id, dedupe_key, facility_id, contact_id, phone_id, route_type, label, status, provenance, evidence_id, source_date, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, 'facility_switchboard', 'Front desk', 'active', 'live', ?, '2026-11-18', ?, ?)`,
  );
  const insContact = db.prepare(
    `INSERT INTO contacts (id, dedupe_key, facility_id, org_id, full_name, title, target_role, role_category, status, provenance, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'Packaging manager', 'Packaging manager', 'packaging', 'active', 'live', ?, ?)`,
  );
  db.transaction(() => {
    for (let i = 0; i < N; i++) {
      const [city, zip] = CITIES[i % CITIES.length];
      const slug = `perf${i}`;
      const name = `Perf Test Foods ${i}`;
      const org = newId("org");
      insOrg.run(org, name, `perf test foods ${i}`, `${slug}.perf.example`, `https://${slug}.perf.example/`, ts, ts);
      const fac = newId("fac");
      const line = `${100 + (i % 400) * 10} ${["Test", "Harbor", "Mill", "Dock"][i % 4]} Street`;
      insFac.run(fac, `addr:${slug}|${zip}`, `${name} — ${city} site`, org, line, city, zip, `https://${slug}.perf.example/`, ts, ts);
      const src = newId("src");
      insSrc.run(src, `https://${slug}.perf.example/about`, `About — ${name}`, `${slug}.perf.example`, ts, ts);
      const addr = newId("ev");
      insEv.run(addr, `${fac}|address|${line}`, fac, "address", `Site address: ${line}`, `${line}, ${city}, CA ${zip}`, `${name}, ${line}, ${city}, CA ${zip} · (510) 555-${String(1000 + i).slice(-4)}`, src, ts, ts, ts);
      const p = PRODUCTS[i % PRODUCTS.length];
      const s1 = STEPS[i % STEPS.length];
      const s2 = STEPS[(i + 2) % STEPS.length];
      for (const [field, value, quote] of [
        ["product", p, `At our ${city} plant we make ${p} for grocery stores.`],
        ["work_step", s1, `Our crew handles ${s1} on the second shift at the ${city} plant.`],
        ["work_step", s2, `We added ${s2} to the line last year.`],
        ["facility_type", "production_plant", `Our ${city} production facility opened in 2015.`],
      ] as const) {
        const ev = newId("ev");
        insEv.run(ev, `${fac}|${field}|${value}`, fac, field, `${field}: ${value}`, value, quote, src, ts, ts, ts);
        if (field !== "facility_type") insTag.run(fac, field, value, ev, ts);
      }
      const ph = newId("ph");
      insPhone.run(ph, `+1510555${String(1000 + i).slice(-4)}`, `(510) 555-${String(1000 + i).slice(-4)}`, fac, org, addr, ts, ts);
      const rt = newId("rt");
      insRoute.run(rt, `${fac}||${ph}||`, fac, ph, addr, ts, ts);
      insContact.run(newId("ct"), `${fac}|lead${i}`, fac, org, `Pat Tester${i}`, ts, ts);
      ids.push(fac);
      routeOf.set(fac, rt);
    }
    // Saved lists (100 results each) and briefs about some of the sites.
    for (let s = 0; s < 10; s++) {
      const sid = `ss_perf_${s}`;
      db.prepare(
        `INSERT INTO saved_searches (id, name, query_text, input_kind, criteria_json, status, provenance, result_count, executed_at, created_at, updated_at)
         VALUES (?, ?, ?, 'saved_records', '{}', 'succeeded', 'fixture', 100, ?, ?, ?)`,
      ).run(sid, `Perf list ${s}`, `Perf list ${s}`, ts, ts, ts);
      for (let k = 0; k < 100; k++) {
        const fid = ids[(s * 97 + k * 7) % N];
        db.prepare(
          `INSERT OR IGNORE INTO search_results (id, saved_search_id, facility_id, rank, match_kind, match_reason, provenance, created_at)
           VALUES (?, ?, ?, ?, 'workflow_comparison', 'Listed in the perf list.', 'fixture', ?)`,
        ).run(`${sid}_r${k}`, sid, fid, k + 1, ts);
      }
    }
    for (let b = 0; b < 30; b++) {
      const fid = ids[b * 31];
      const f = db.prepare(`SELECT operator_org_id FROM facilities WHERE id = ?`).get(fid) as { operator_org_id: string };
      db.prepare(
        `INSERT INTO briefs (id, run_id, org_id, facility_id, query, status, provenance, as_of, content_json, created_at, updated_at)
         VALUES (?, NULL, ?, ?, 'Perf brief', 'draft', 'live', '2026-11-18', '{}', ?, ?)`,
      ).run(`brief_perf_${b}`, f.operator_org_id, fid, ts, ts);
    }
  })();
}

const timed = <T>(fn: () => T): { ms: number; value: T } => {
  const t = performance.now();
  const value = fn();
  return { ms: performance.now() - t, value };
};

beforeAll(() => {
  ({ db, cleanup } = reviewDb());
  generate(db);
});
afterAll(() => cleanup());

describe(`revalidation on a ${N}-facility workspace`, () => {
  it("a full pass, then a no-op full pass, a scoped pass after a call, and a review decision stay within budget", () => {
    const full = timed(() => revalidateWorkspace(db, NOW));
    expect(full.value.total).toBeGreaterThan(0);
    const again = timed(() => revalidateWorkspace(db, NOW));
    expect(again.value.total).toBe(0);
    const fid = ids[123];
    const scoped = timed(() => revalidateWorkspace(db, NOW, { facilityIds: [fid] }));
    const call = timed(() => saveCall(db, { idempotencyKey: "perf-1", facilityId: fid, routeId: routeOf.get(fid)!, outcome: "no_answer", notes: "Perf call" }, NOW));
    const decision = timed(() => recordReviewDecision(db, { subjectType: "facility", subjectKey: ids[456], decision: "confirm" }, NOW));
    console.log(
      `[perf] ${N} facilities: full ${full.ms.toFixed(0)} ms · no-op full ${again.ms.toFixed(0)} ms · scoped ${scoped.ms.toFixed(0)} ms · call save ${call.ms.toFixed(0)} ms · decision ${decision.ms.toFixed(0)} ms`,
    );
    // Measured ~0.3 s scoped, ~0.2 s per call save / decision and ~3 s for a full pass at this size (it was 3.7 s, 3.4 s,
    // 2.6 s and 20 s before the passes were made proportional); the budgets leave room for slower CI machines.
    expect(scoped.ms).toBeLessThan(1200);
    expect(call.ms).toBeLessThan(1200);
    expect(decision.ms).toBeLessThan(1500);
    expect(again.ms).toBeLessThan(12000);
  });
});
