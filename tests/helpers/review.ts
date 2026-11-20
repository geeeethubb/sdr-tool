/**
 * Builders for the credibility-review tests. TEST DATA ONLY: invented businesses on *.example domains (plus a few
 * platform hosts so the URL-shaped rules are exercised). Every database is a temp file, never ./data.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, type DB } from "@/lib/db";
import { addEvidence, upsertFacility, upsertOrganization, upsertPhone, upsertRoute, upsertSource } from "@/lib/repo";
import type { FacilityType, Provenance, RouteType } from "@/lib/types";

export function reviewDb(): { db: DB; cleanup: () => void } {
  const file = path.join(os.tmpdir(), `sdr-review-${crypto.randomUUID()}.sqlite`);
  const db = openDb(file);
  return {
    db,
    cleanup: () => {
      try {
        db.close();
      } catch {
        /* closed */
      }
      for (const f of [file, `${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
    },
  };
}

export interface SiteSpec {
  /** Stored facility name, as research builds it ("<business> — <city> site"). */
  name: string;
  /** Operator organization (created when given). */
  org?: { name: string; domain?: string | null } | null;
  address?: string | null;
  city?: string;
  state?: string;
  zip?: string | null;
  provenance?: Provenance;
  website?: string | null;
  type?: FacilityType;
  /** The page the address was read from. */
  source?: { url: string; title: string; publishedAt?: string | null } | null;
  /** Quote printed with the address on that page. */
  addressQuote?: string | null;
  /** More quotes from the same page (field, value, quote). */
  quotes?: { field: string; value: string; quote: string }[];
  /** Additional pages that state the same address. */
  otherSources?: { url: string; title: string }[];
  phone?: { raw: string; routeType?: RouteType; label?: string } | null;
  inside?: boolean;
  /** Mark the address evidence as hand-checked saved research (no run id). */
  savedEvidence?: boolean;
}

let seq = 0;

/** Store a site exactly as research would: source, organization, facility, address evidence with its quote. */
export function seedSite(db: DB, s: SiteSpec): { facilityId: string; orgId: string | null; sourceId: string | null } {
  const provenance = s.provenance ?? "live";
  const orgId = s.org ? upsertOrganization(db, { name: s.org.name, domain: s.org.domain ?? null, provenance }) : null;
  const facilityId = upsertFacility(db, {
    name: s.name,
    operatorOrgId: orgId,
    addressLine: s.address === undefined ? `${100 + ++seq} Review Test St` : s.address,
    city: s.city ?? "Oakland",
    state: s.state ?? "CA",
    zip: s.zip === undefined ? "94607" : s.zip,
    facilityType: s.type ?? "production_plant",
    facilityTypeStatus: "published",
    website: s.website ?? null,
    provenance,
    researchedAt: "2026-11-18T18:00:00.000Z",
  });
  if (s.inside !== false) db.prepare(`UPDATE facilities SET territory_status = 'inside', territory_checked_at = ? WHERE id = ?`).run("2026-11-18T18:00:00.000Z", facilityId);
  let sourceId: string | null = null;
  const evProv: Provenance = s.savedEvidence ? "saved" : provenance;
  const runId = s.savedEvidence ? null : "run_test";
  if (s.source) {
    sourceId = upsertSource(db, {
      url: s.source.url,
      title: s.source.title,
      provider: s.savedEvidence ? "saved" : "fixture",
      provenance: evProv,
      publishedAt: s.source.publishedAt ?? null,
      retrievedAt: "2026-11-18T18:00:00.000Z",
    });
    if (s.address !== null) {
      addEvidence(db, {
        subjectType: "facility",
        subjectId: facilityId,
        field: "address",
        claim: `Site address: ${s.address ?? "test"}`,
        value: `${s.address ?? "test"}, ${s.city ?? "Oakland"}, ${s.state ?? "CA"} ${s.zip ?? ""}`.trim(),
        status: "published",
        quote: s.addressQuote ?? s.address ?? null,
        sourceId,
        observedAt: "2026-11-18",
        provenance: evProv,
        runId,
      });
    }
    for (const q of s.quotes ?? []) {
      addEvidence(db, {
        subjectType: "facility",
        subjectId: facilityId,
        field: q.field,
        claim: `${q.field}: ${q.value}`,
        value: q.value,
        status: "published",
        quote: q.quote,
        sourceId,
        observedAt: "2026-11-18",
        provenance: evProv,
        runId,
      });
    }
  }
  for (const o of s.otherSources ?? []) {
    const sid = upsertSource(db, { url: o.url, title: o.title, provider: "fixture", provenance, retrievedAt: "2026-11-18T18:00:00.000Z" });
    addEvidence(db, {
      subjectType: "facility",
      subjectId: facilityId,
      field: "address",
      claim: `Site address (second source): ${s.address ?? ""}`,
      value: `${s.address ?? ""}|${o.url}`,
      status: "published",
      quote: s.address ?? null,
      sourceId: sid,
      observedAt: "2026-11-18",
      provenance,
      runId: "run_test",
    });
  }
  if (s.phone) {
    const evId = addEvidence(db, {
      subjectType: "facility",
      subjectId: facilityId,
      field: "phone",
      claim: `Phone ${s.phone.raw}`,
      value: s.phone.raw,
      status: "published",
      quote: `${s.address ?? ""} ${s.phone.raw}`,
      sourceId,
      observedAt: "2026-11-18",
      provenance: evProv,
      runId,
    });
    const phoneId = upsertPhone(db, { raw: s.phone.raw, kind: "switchboard", facilityId, orgId, provenance, evidenceId: evId, sourceDate: "2026-11-18" });
    upsertRoute(db, {
      facilityId,
      phoneId,
      routeType: s.phone.routeType ?? "facility_switchboard",
      label: s.phone.label ?? "Front desk",
      provenance,
      evidenceId: evId,
      sourceDate: "2026-11-18",
    });
  }
  return { facilityId, orgId, sourceId };
}

export function facilityRow(db: DB, id: string): Record<string, unknown> {
  return db.prepare(`SELECT * FROM facilities WHERE id = ?`).get(id) as Record<string, unknown>;
}

export function links(db: DB): { facility_id: string; canonical_facility_id: string; relation: string; origin: string }[] {
  return db.prepare(`SELECT facility_id, canonical_facility_id, relation, origin FROM facility_links ORDER BY facility_id, canonical_facility_id`).all() as {
    facility_id: string;
    canonical_facility_id: string;
    relation: string;
    origin: string;
  }[];
}
