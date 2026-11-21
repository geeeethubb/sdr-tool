/**
 * Rep review decisions (POST /api/review-decisions). A decision always wins over the automatic credibility rules: it is
 * stored in review_decisions (one row per subject and decision kind; the latest decision for a subject wins because a
 * conflicting earlier one is removed, and every decision is also written to audit_log), then the revalidation pass runs
 * for that subject.
 *
 *   facility        confirm (identity is right) · reject (not a real site) · rename (use value.name as the display name)
 *   search_result   confirm · reject                    subjectKey '<savedSearchId>|<facilityId>' (result ids change on retry)
 *   contact         confirm · reject · rename           (applied by the contacts pass; contact names are never rewritten)
 *   facility_link   link (same site) · unlink (not the same site)   subjectKey '<facilityId>|<canonicalFacilityId>'
 *   route           retype (value.routeType) · confirm (keep the stored type)   applied by the routes pass; the route's
 *                   origin (published / rep / call) and evidence are never changed
 */
import { z } from "zod";
import type { DB } from "../db";
import type { ReviewDecisionRequest, ReviewDecisionResponse } from "../api-types";
import { audit } from "../repo";
import { notFound } from "../http";
import { newId, nowIso } from "../util/ids";
import { pairKey } from "./duplicates";
import { revalidateWorkspace, type RevalidationScope } from "./revalidate";

const ALLOWED: Record<ReviewDecisionRequest["subjectType"], ReviewDecisionRequest["decision"][]> = {
  facility: ["confirm", "reject", "rename"],
  search_result: ["confirm", "reject"],
  contact: ["confirm", "reject", "rename"],
  facility_link: ["link", "unlink"],
  route: ["retype", "confirm"],
};

/** Decisions that cancel each other for the same subject (the newer one replaces the older). */
const CONFLICTS: Record<ReviewDecisionRequest["decision"], ReviewDecisionRequest["decision"][]> = {
  confirm: ["reject", "retype"],
  reject: ["confirm", "rename"],
  rename: ["reject"],
  link: ["unlink"],
  unlink: ["link"],
  retype: ["confirm"],
};

const id = z.string().trim().min(1).max(100).regex(/^[^|]+$/, "Invalid id");
const ROUTE_TYPES = ["direct_line", "facility_switchboard", "company_line", "corporate_office", "referral", "email", "web_form"] as const;

export const reviewDecisionSchema = z
  .object({
    subjectType: z.enum(["facility", "search_result", "contact", "facility_link", "route"]),
    subjectKey: z.string().trim().min(1).max(250),
    decision: z.enum(["confirm", "reject", "rename", "link", "unlink", "retype"]),
    value: z
      .object({
        // Control and format characters (NUL, bidi overrides, zero-width marks) never belong in a business or person name.
        name: z
          .string()
          .transform((s) => s.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim())
          .pipe(z.string().min(1, "Enter a name").max(200))
          .optional(),
        routeType: z.enum(ROUTE_TYPES).optional(),
      })
      .nullish(),
    note: z
      .string()
      .max(1000)
      .nullish()
      .transform((s) => (s && s.trim() ? s.trim() : null)),
  })
  .superRefine((v, ctx) => {
    if (!ALLOWED[v.subjectType].includes(v.decision))
      ctx.addIssue({ code: "custom", path: ["decision"], message: `A ${v.subjectType.replace("_", " ")} decision must be one of: ${ALLOWED[v.subjectType].join(", ")}` });
    if (v.decision === "rename" && !v.value?.name) ctx.addIssue({ code: "custom", path: ["value", "name"], message: "Enter the name to use" });
    if (v.decision === "retype" && !v.value?.routeType) ctx.addIssue({ code: "custom", path: ["value", "routeType"], message: "Choose the route type" });
    // Parts are compared exactly as resolveSubject reads them (trimmed): "A | A" is the same facility twice.
    const parts = v.subjectKey.split("|").map((p) => p.trim());
    const pair = v.subjectType === "search_result" || v.subjectType === "facility_link";
    if (pair ? parts.length !== 2 || parts.some((p) => !id.safeParse(p).success) : !id.safeParse(v.subjectKey).success)
      ctx.addIssue({ code: "custom", path: ["subjectKey"], message: pair ? "Use '<id>|<id>'" : "Invalid id" });
    if (v.subjectType === "facility_link" && parts.length === 2 && parts[0] === parts[1])
      ctx.addIssue({ code: "custom", path: ["subjectKey"], message: "A facility cannot be linked to itself" });
  });

export type ReviewDecisionInput = z.input<typeof reviewDecisionSchema>;

function exists(db: DB, table: string, rowId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(rowId);
}

interface Resolved {
  key: string;
  facilityId: string | null;
  scope: RevalidationScope;
}

function resolveSubject(db: DB, req: z.output<typeof reviewDecisionSchema>): Resolved {
  const [a, b] = req.subjectKey.split("|").map((s) => s.trim());
  switch (req.subjectType) {
    case "facility":
      if (!exists(db, "facilities", a)) throw notFound("Facility");
      return { key: a, facilityId: a, scope: { facilityIds: [a] } };
    case "search_result": {
      const row = db.prepare(`SELECT 1 FROM search_results WHERE saved_search_id = ? AND facility_id = ?`).get(a, b);
      if (!row) throw notFound("Search result");
      return { key: `${a}|${b}`, facilityId: b, scope: { facilityIds: [b], savedSearchIds: [a] } };
    }
    case "contact": {
      const c = db.prepare(`SELECT facility_id, org_id FROM contacts WHERE id = ?`).get(a) as { facility_id: string | null; org_id: string | null } | undefined;
      if (!c) throw notFound("Contact");
      const briefIds = c.org_id
        ? (db.prepare(`SELECT id FROM briefs WHERE org_id = ?`).all(c.org_id) as { id: string }[]).map((r) => r.id)
        : [];
      return { key: a, facilityId: c.facility_id, scope: { facilityIds: c.facility_id ? [c.facility_id] : [], briefIds } };
    }
    case "facility_link": {
      if (!exists(db, "facilities", a) || !exists(db, "facilities", b)) throw notFound("Facility");
      return { key: req.decision === "unlink" ? pairKey(a, b) : `${a}|${b}`, facilityId: a, scope: { facilityIds: [a, b] } };
    }
    case "route": {
      const r = db.prepare(`SELECT facility_id FROM contact_routes WHERE id = ?`).get(a) as { facility_id: string } | undefined;
      if (!r) throw notFound("Route");
      return { key: a, facilityId: r.facility_id, scope: { facilityIds: [r.facility_id] } };
    }
  }
}

/**
 * A rep's route type for one route (the facility contact form re-entering a known number with a type, or POST
 * /api/review-decisions 'route' 'retype'): stored as a review decision so the routes pass never reverts it. The route's
 * origin (published / rep / call) and its evidence stay as they are. No revalidation here: the caller runs it.
 */
export function storeRouteRetype(db: DB, routeId: string, routeType: string, note: string | null, ts: string): void {
  db.prepare(`DELETE FROM review_decisions WHERE subject_type = 'route' AND subject_key = ? AND decision = 'confirm'`).run(routeId);
  db.prepare(
    `INSERT INTO review_decisions (id, subject_type, subject_key, decision, value_json, note, decided_at) VALUES (?, 'route', ?, 'retype', ?, ?, ?)
     ON CONFLICT(subject_type, subject_key, decision) DO UPDATE SET value_json = excluded.value_json, note = excluded.note, decided_at = excluded.decided_at`,
  ).run(newId("rd"), routeId, JSON.stringify({ routeType }), note, ts);
  audit(db, "review_route", routeId, "review_retype", { value: { routeType }, note, at: ts });
}

/** Store a rep decision (latest wins), log it, and revalidate the subject — all in one transaction. */
export function recordReviewDecision(db: DB, body: ReviewDecisionInput | unknown, now: Date = new Date()): ReviewDecisionResponse {
  const req = reviewDecisionSchema.parse(body);
  const ts = nowIso(now);
  return db.transaction((): ReviewDecisionResponse => {
    const subject = resolveSubject(db, req);
    const del = db.prepare(`DELETE FROM review_decisions WHERE subject_type = ? AND subject_key = ? AND decision = ?`);
    for (const c of CONFLICTS[req.decision]) {
      if (req.subjectType === "facility_link") {
        const [a, b] = req.subjectKey.split("|").map((s) => s.trim());
        for (const k of [`${a}|${b}`, `${b}|${a}`]) del.run(req.subjectType, k, c);
      } else {
        del.run(req.subjectType, subject.key, c);
      }
    }
    if (req.subjectType === "facility_link" && req.decision === "link") {
      // One canonical per pair: a link in the other direction is replaced.
      const [a, b] = req.subjectKey.split("|").map((s) => s.trim());
      del.run(req.subjectType, `${b}|${a}`, "link");
    }
    const value = req.value?.name ? JSON.stringify({ name: req.value.name }) : req.value?.routeType ? JSON.stringify({ routeType: req.value.routeType }) : null;
    db.prepare(
      `INSERT INTO review_decisions (id, subject_type, subject_key, decision, value_json, note, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(subject_type, subject_key, decision) DO UPDATE SET value_json = excluded.value_json, note = excluded.note, decided_at = excluded.decided_at`,
    ).run(newId("rd"), req.subjectType, subject.key, req.decision, value, req.note ?? null, ts);
    audit(db, `review_${req.subjectType}`, subject.key, `review_${req.decision}`, { value: req.value ?? null, note: req.note ?? null, at: ts });
    revalidateWorkspace(db, now, subject.scope);
    return { ok: true, facilityId: subject.facilityId };
  }).immediate();
}

/** Decisions recorded for a facility (its own, its search results and its links), newest first. */
export function decisionsForFacility(db: DB, facilityId: string): { decision: string; decidedAt: string; note: string | null }[] {
  const rows = db
    .prepare(
      `SELECT subject_type, subject_key, decision, note, decided_at FROM review_decisions
       WHERE (subject_type = 'facility' AND subject_key = ?)
          OR (subject_type = 'search_result' AND subject_key LIKE ?)
          OR (subject_type = 'facility_link' AND (subject_key LIKE ? OR subject_key LIKE ?))
       ORDER BY decided_at DESC, id`,
    )
    .all(facilityId, `%|${facilityId}`, `${facilityId}|%`, `%|${facilityId}`) as {
    subject_type: string;
    subject_key: string;
    decision: string;
    note: string | null;
    decided_at: string;
  }[];
  return rows
    .filter((r) => (r.subject_type === "facility" ? r.subject_key === facilityId : r.subject_key.split("|").includes(facilityId)))
    .map((r) => ({ decision: r.decision, decidedAt: r.decided_at, note: r.note }));
}
