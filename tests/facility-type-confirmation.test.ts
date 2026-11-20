/**
 * The facility type rule (docs/pilot/IMPLEMENTATION_PLAN.md B13): one rule for the brief and the facility read model.
 * Temp database, invented businesses (*.test domains). Acceptance of the type evidence is set on the stored row, the
 * value the review pass writes and EvidenceJudge reads first.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { openDb, type DB } from "@/lib/db";
import type { FacilityType } from "@/lib/types";
import { addEvidence, upsertFacility, upsertSource } from "@/lib/repo";
import { facilityTypeConfirmation } from "@/lib/review/content";
import { EvidenceJudge } from "@/lib/review/evidence";

const NOW = "2026-11-18T20:00:00.000Z";
const opened: { db: DB; file: string }[] = [];
function tmpDb(): DB {
  const file = path.join(os.tmpdir(), `sdr-ftc-${crypto.randomUUID()}.sqlite`);
  const db = openDb(file);
  opened.push({ db, file });
  return db;
}
afterEach(() => {
  for (const { db, file } of opened.splice(0)) {
    db.close();
    for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  }
});

function facility(db: DB, key: string, type: FacilityType, typeStatus: "published" | "hypothesis" = "published"): string {
  return upsertFacility(db, {
    name: `${key} Foods — Harbor plant`,
    addressLine: `${key.length} Pier Rd`,
    city: "Alameda",
    state: "CA",
    zip: "94501",
    facilityType: type,
    facilityTypeStatus: typeStatus,
    provenance: "live",
    researchedAt: NOW,
  });
}
function typeEvidence(db: DB, fac: string, type: FacilityType, acceptance: "accepted" | "weak" | "rejected"): string {
  const src = upsertSource(db, { url: `https://${fac}.test/about`, title: "About", provider: "claude", provenance: "live", retrievedAt: NOW });
  const id = addEvidence(db, {
    subjectType: "facility",
    subjectId: fac,
    field: "facility_type",
    claim: `Facility type: ${type}`,
    value: type,
    status: "published",
    quote: "Our plant bakes and packs every order.",
    sourceId: src,
    observedAt: NOW,
    provenance: "live",
    retrievedAt: NOW,
  });
  db.prepare(`UPDATE evidence SET acceptance = ? WHERE id = ?`).run(acceptance, id);
  return id;
}

describe("facilityTypeConfirmation", () => {
  it("accepted type evidence → confirmed, basis accepted", () => {
    const db = tmpDb();
    const f = facility(db, "Bayview", "production_plant");
    typeEvidence(db, f, "production_plant", "accepted");
    expect(facilityTypeConfirmation(db, f, new EvidenceJudge(db))).toEqual({ typeVerified: true, typeConfirmed: true, typeBasis: "accepted" });
  });

  it("only weak type evidence → not verified, basis weak_only", () => {
    const db = tmpDb();
    const f = facility(db, "Larkspur", "production_plant");
    typeEvidence(db, f, "production_plant", "weak");
    expect(facilityTypeConfirmation(db, f)).toEqual({ typeVerified: false, typeConfirmed: false, typeBasis: "weak_only" });
  });

  it("a directory-like identity hold → not confirmed, basis identity_unresolved", () => {
    const db = tmpDb();
    const f = facility(db, "Ridgeway", "production_plant");
    typeEvidence(db, f, "production_plant", "accepted");
    db.prepare(`UPDATE facilities SET review_status = 'needs_review', review_reasons_json = ? WHERE id = ?`).run(
      JSON.stringify([{ code: "directory_or_map_page", text: "The page lists several businesses." }]),
      f,
    );
    expect(facilityTypeConfirmation(db, f)).toEqual({ typeVerified: true, typeConfirmed: false, typeBasis: "identity_unresolved" });
  });

  it("a hold for another reason (possible duplicate) is not an identity problem", () => {
    const db = tmpDb();
    const f = facility(db, "Seacliff", "production_plant");
    db.prepare(`UPDATE facilities SET review_status = 'needs_review', review_reasons_json = ? WHERE id = ?`).run(
      JSON.stringify([{ code: "possible_duplicate", text: "May be the same site as another record." }]),
      f,
    );
    expect(facilityTypeConfirmation(db, f).typeConfirmed).toBe(true);
  });

  it("no type evidence + verified status → typeVerified true", () => {
    const db = tmpDb();
    const f = facility(db, "Northgate", "co_packer");
    const r = facilityTypeConfirmation(db, f);
    expect(r.typeVerified).toBe(true);
    expect(r.typeConfirmed).toBe(true);
  });

  it("unconfirmed type or a hypothesis status → not verified, basis null; unknown facility → all false", () => {
    const db = tmpDb();
    const a = facility(db, "Eastshore", "unconfirmed", "hypothesis");
    expect(facilityTypeConfirmation(db, a)).toEqual({ typeVerified: false, typeConfirmed: false, typeBasis: null });
    const b = facility(db, "Westpoint", "production_plant", "hypothesis");
    expect(facilityTypeConfirmation(db, b)).toEqual({ typeVerified: false, typeConfirmed: false, typeBasis: null });
    expect(facilityTypeConfirmation(db, "fac_missing")).toEqual({ typeVerified: false, typeConfirmed: false, typeBasis: null });
  });
});
