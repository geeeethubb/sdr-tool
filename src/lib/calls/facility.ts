/**
 * Facility detail (one record shared by every campaign), plus the rep's corrections: add or correct a contact and
 * route, retire/restore a route, account do-not-contact, and the dial log (opening the dialer is not an attempt).
 */
import { z } from "zod";
import type { DB } from "../db";
import { parseJson } from "../db";
import type {
  ContactView,
  DialRequest,
  DialResponse,
  DncRequest,
  EvidenceView,
  FacilityDetail,
  RouteView,
  UpdateRouteRequest,
  UpsertContactRequest,
} from "../api-types";
import type { ContactNameStatus, EvidenceStatus, FormicReferenceKind, PhoneKind, Provenance, RouteType, TagKind } from "../types";
import { ROUTE_TYPE_LABEL } from "../types";
import { evidenceForSubjects, facilityCard, facilityDnc, followUpViews, getFacilityRow, routeViews, siteGroupIds, type FacilityRow } from "../read";
import { decisionsForFacility, storeRouteRetype } from "../review/decisions";
import { revalidateAfterWrite } from "../review/revalidate";
import { addEvidence, audit, contactKey, strongerProvenance, strongerStatus, upsertContact, upsertPhone, upsertRoute } from "../repo";
import { badRequest, conflict, notFound } from "../http";
import { newId, nowIso } from "../util/ids";
import { parsePhone, telUri } from "../util/phone";
import { isoDate } from "../util/time";
import { matchReasonsForFacility } from "../research/discovery";
import { briefSummariesForFacility } from "../research/company";
import { activityViews } from "./activity";
import { contactLabel, guessRoleCategory, idStr, optId, optText, parseWith, placeholders, sdrName, type ContactRow } from "./common";
import { restoreRoute, retireNumber, retireRoute } from "./retire";
import { buildCallPrep } from "./prep";
import { facilityTypeConfirmation } from "../review/content";
import { EvidenceJudge } from "../review/evidence";
import { tagStrength } from "../research/brief";

/* ------------------------------------------------------------------ */
/* Detail                                                              */
/* ------------------------------------------------------------------ */

interface OrgLite {
  id: string;
  name: string;
  dnc: number;
  dnc_reason: string | null;
}

export interface FacilityDetailOptions {
  /** The search the rep came from (?from=search:<id>): its result supplies the call prep's fit. */
  searchId?: string | null;
}

export function getFacilityDetail(db: DB, id: string, now: Date, opts: FacilityDetailOptions = {}): FacilityDetail {
  const card = facilityCard(db, id);
  const row = getFacilityRow(db, id);
  if (!card || !row) throw notFound("Facility");

  const orgIds = [row.operator_org_id, row.brand_org_id, row.parent_org_id].filter((x): x is string => !!x);
  const orgs = orgIds.length
    ? (db.prepare(`SELECT id, name, dnc, dnc_reason FROM organizations WHERE id IN (${placeholders(orgIds.length)})`).all(...orgIds) as OrgLite[])
    : [];
  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const aliasRows = orgIds.length
    ? (db.prepare(`SELECT alias FROM org_aliases WHERE org_id IN (${placeholders(orgIds.length)}) ORDER BY alias`).all(...orgIds) as { alias: string }[])
    : [];
  const aliases = dedupeCi(aliasRows.map((a) => a.alias));
  const dncOrg = orgIds.map((oid) => orgById.get(oid)).find((o) => o && Number(o.dnc) === 1) ?? null;

  const judge = new EvidenceJudge(db);
  const tagRows = db
    .prepare(`SELECT kind, value, status, evidence_id FROM facility_tags WHERE facility_id = ? ORDER BY kind, value`)
    .all(id) as { kind: TagKind; value: string; status: EvidenceStatus; evidence_id: string | null }[];
  const ownEvidence = evidenceForSubjects(db, "facility", [id]);
  // Each tag carries the review's verdict on its evidence (accepted / weak / rejected), as the brief judges it.
  const tags = tagRows.map((t) => ({ kind: t.kind, value: t.value, status: t.status, acceptance: tagStrength(judge, t, ownEvidence) }));
  const typeConfirmation = facilityTypeConfirmation(db, id, judge);

  // One actionable site (spec §3): a canonical facility reads and acts on the routes, contacts, call history, follow-ups,
  // campaign memberships and evidence of the records linked to it as the same site; each row keeps its own facility id.
  const group = siteGroupIds(db, id);
  const linkedIds = group.slice(1);
  const routes = routeViews(db, id);
  const contacts = contactViews(db, group, orgIds, routes);

  const phoneIds = [
    ...new Set([
      ...routes.map((r) => r.phone?.id).filter((x): x is string => !!x),
      ...(db.prepare(`SELECT id FROM phone_numbers WHERE facility_id IN (${placeholders(group.length)})`).all(...group) as { id: string }[]).map((r) => r.id),
    ]),
  ];
  const evidence = mergeEvidence([
    evidenceForSubjects(db, "facility", [id, ...linkedIds]),
    evidenceForSubjects(db, "contact", contacts.map((c) => c.id)),
    evidenceForSubjects(db, "organization", orgIds),
    evidenceForSubjects(db, "phone", phoneIds),
  ]);

  const briefs = briefSummariesForFacility(db, id);
  const campaigns = db
    .prepare(
      `SELECT DISTINCT c.id, c.name, c.created_at FROM campaign_members cm JOIN campaigns c ON c.id = cm.campaign_id
       WHERE cm.facility_id IN (${placeholders(group.length)}) AND cm.status = 'active' ORDER BY c.created_at, c.id`,
    )
    .all(...group)
    .map((r) => ({ id: (r as { id: string }).id, name: (r as { name: string }).name }));

  const crmRows = (
    orgIds.length
      ? db
          .prepare(
            `SELECT id, tab, raw_json FROM import_rows WHERE facility_id = ? OR org_id IN (${placeholders(orgIds.length)})
             ORDER BY created_at, tab, row_number`,
          )
          .all(id, ...orgIds)
      : db.prepare(`SELECT id, tab, raw_json FROM import_rows WHERE facility_id = ? ORDER BY created_at, tab, row_number`).all(id)
  ) as { id: string; tab: string; raw_json: string }[];

  return {
    facility: {
      ...card,
      website: row.website,
      timezone: row.timezone,
      lat: row.lat,
      lng: row.lng,
      territory: {
        status: row.territory_status,
        method: row.territory_method as FacilityDetail["facility"]["territory"]["method"],
        zone: row.territory_zone,
        evidence: row.territory_evidence,
        checkedAt: row.territory_checked_at,
      },
      facilityTypeStatus: row.facility_type_status,
      operatorOrgId: row.operator_org_id,
      brandOrgId: row.brand_org_id,
      parentOrgId: row.parent_org_id,
      parentName: row.parent_org_id ? (orgById.get(row.parent_org_id)?.name ?? null) : null,
      aliases,
      dncReason: dncOrg ? (dncOrg.dnc_reason ?? "Do not contact") : null,
      typeConfirmed: typeConfirmation.typeConfirmed,
      typeBasis: typeConfirmation.typeBasis,
    },
    tags,
    contacts,
    routes,
    evidence,
    matchReasons: matchReasonsForFacility(db, id),
    briefs,
    campaigns,
    history: activityViews(db, group.length > 1 ? { facilityIds: group } : { facilityId: id }, now),
    followUps: followUpViews(db, { facilityIds: group, status: "all", now }),
    crm: {
      status: card.crmStatus,
      owner: card.accountOwner,
      rows: crmRows.map((r) => ({ importRowId: r.id, tab: r.tab, raw: parseJson<Record<string, unknown>>(r.raw_json, {}) })),
    },
    formicReferences: formicReferences(db, id, orgIds, briefs.map((b) => b.id)),
    review: facilityReview(db, id, card, row),
    // The same call prep as Calls and the brief (decision 6); the search the rep came from supplies the fit.
    callPrep: buildCallPrep(db, id, { now, searchId: opts.searchId ?? null, judge }),
  };
}

export function contactViews(db: DB, facilityId: string | string[], orgIds: string[], routes: RouteView[]): ContactView[] {
  const facIds = Array.isArray(facilityId) ? facilityId : [facilityId];
  const rows = (
    orgIds.length
      ? db
          .prepare(
            `SELECT * FROM contacts WHERE facility_id IN (${placeholders(facIds.length)}) OR (facility_id IS NULL AND org_id IN (${placeholders(orgIds.length)}))`,
          )
          .all(...facIds, ...orgIds)
      : db.prepare(`SELECT * FROM contacts WHERE facility_id IN (${placeholders(facIds.length)})`).all(...facIds)
  ) as (ContactRow & { evidence_id: string | null })[];
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const ph = placeholders(ids.length);
  const evStatus = new Map<string, EvidenceStatus>();
  for (const e of db
    .prepare(`SELECT subject_id, status FROM evidence WHERE subject_type = 'contact' AND subject_id IN (${ph})`)
    .all(...ids) as { subject_id: string; status: EvidenceStatus }[]) {
    const cur = evStatus.get(e.subject_id);
    evStatus.set(e.subject_id, cur ? strongerStatus(cur, e.status) : e.status);
  }
  const linked = new Map<string, EvidenceStatus>();
  const evIds = rows.map((r) => r.evidence_id).filter((x): x is string => !!x);
  if (evIds.length)
    for (const e of db.prepare(`SELECT id, status FROM evidence WHERE id IN (${placeholders(evIds.length)})`).all(...evIds) as {
      id: string;
      status: EvidenceStatus;
    }[])
      linked.set(e.id, e.status);
  const referrers = new Map(
    (
      db
        .prepare(
          `SELECT id, full_name, title, target_role FROM contacts WHERE id IN (SELECT referred_by_contact_id FROM contacts WHERE id IN (${ph}))`,
        )
        .all(...ids) as { id: string; full_name: string | null; title: string | null; target_role: string | null }[]
    ).map((r) => [r.id, r]),
  );
  const order = { active: 0, left_company: 1, retired: 2 } as const;
  return rows
    .sort((a, b) => order[a.status] - order[b.status] || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .map((c) => {
      const ref = c.referred_by_contact_id ? referrers.get(c.referred_by_contact_id) : undefined;
      const own = c.evidence_id ? linked.get(c.evidence_id) : undefined;
      const any = evStatus.get(c.id);
      return {
        id: c.id,
        facilityId: c.facility_id,
        fullName: c.full_name,
        title: c.title,
        targetRole: c.target_role,
        roleCategory: c.role_category,
        status: c.status,
        provenance: c.provenance as Provenance,
        email: c.email,
        referredBy: (ref ? (ref.full_name ?? contactLabel(ref)) : null) ?? c.referred_by_text ?? null,
        routes: routes.filter((r) => r.contactId === c.id),
        evidenceStatus: own && any ? strongerStatus(own, any) : (own ?? any ?? null),
        ...contactNameReview(c as unknown as { full_name: string | null } & Record<string, unknown>),
      };
    });
}

/**
 * Contact-name review state (written by the contacts pass). Until the pass has run on a row: role-only when no name is
 * published, a single token labeled first name only, else ok. Rep- and call-entered names are never downgraded.
 */
export function contactNameReview(c: { full_name: string | null; provenance?: string | null } & Record<string, unknown>): Pick<
  ContactView,
  "nameStatus" | "suggestedName" | "nameReviewReason"
> {
  const stored = (c.name_status as ContactNameStatus | null | undefined) ?? null;
  const fallback: ContactNameStatus = !c.full_name ? "role_only" : c.full_name.trim().split(/\s+/).length === 1 ? "first_name_only" : "ok";
  return {
    nameStatus: stored ?? fallback,
    suggestedName: (c.suggested_name as string | null | undefined) ?? null,
    nameReviewReason: (c.name_review_reason as string | null | undefined) ?? null,
  };
}

/** Credibility review block of the facility detail: status, reasons, identity basis, names, links, decisions. */
function facilityReview(db: DB, id: string, card: NonNullable<ReturnType<typeof facilityCard>>, row: FacilityRow): NonNullable<FacilityDetail["review"]> {
  const links = db
    .prepare(
      `SELECT l.facility_id, l.canonical_facility_id, l.relation, l.origin, o.id AS other_id, COALESCE(o.display_name, o.name) AS other_name
       FROM facility_links l
       JOIN facilities o ON o.id = CASE WHEN l.facility_id = ? THEN l.canonical_facility_id ELSE l.facility_id END
       WHERE l.facility_id = ? OR l.canonical_facility_id = ?
       ORDER BY CASE l.relation WHEN 'same_site' THEN 0 WHEN 'possible_duplicate' THEN 1 ELSE 2 END, other_name, o.id`,
    )
    .all(id, id, id) as { facility_id: string; canonical_facility_id: string; relation: "same_site" | "possible_duplicate" | "distinct"; origin: "auto" | "rep"; other_id: string; other_name: string }[];
  return {
    status: card.reviewStatus ?? "eligible",
    reasons: card.reviewReasons ?? [],
    identityBasis: row.identity_basis ?? null,
    originalName: card.originalName ?? null,
    suggestedName: row.suggested_name ?? null,
    links: links.map((l) => ({
      facilityId: l.other_id,
      name: l.other_name,
      relation: l.relation,
      origin: l.origin,
      isCanonical: l.relation !== "distinct" && l.canonical_facility_id === l.other_id,
    })),
    decisions: decisionsForFacility(db, id),
  };
}

function mergeEvidence(lists: EvidenceView[][]): EvidenceView[] {
  const seen = new Set<string>();
  const all: EvidenceView[] = [];
  for (const l of lists)
    for (const e of l) {
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      all.push(e);
    }
  return all.sort((a, b) => b.observedAt.localeCompare(a.observedAt) || a.id.localeCompare(b.id));
}

function formicReferences(db: DB, facilityId: string, orgIds: string[], briefIds: string[]): FacilityDetail["formicReferences"] {
  const conds = [`fr.id IN (SELECT br.reference_id FROM brief_references br JOIN briefs b ON b.id = br.brief_id WHERE b.facility_id = ?)`];
  const params: unknown[] = [facilityId];
  if (briefIds.length) {
    conds.push(`fr.id IN (SELECT reference_id FROM brief_references WHERE brief_id IN (${placeholders(briefIds.length)}))`);
    params.push(...briefIds);
  }
  if (orgIds.length) {
    conds.push(`fr.id IN (SELECT reference_id FROM formic_reference_targets WHERE org_id IN (${placeholders(orgIds.length)}))`);
    params.push(...orgIds);
    conds.push(`fr.org_id IN (${placeholders(orgIds.length)})`);
    params.push(...orgIds);
  }
  const rows = db
    .prepare(`SELECT fr.* FROM formic_references fr WHERE ${conds.join(" OR ")} ORDER BY fr.kind, fr.title, fr.id`)
    .all(...params) as {
    id: string;
    kind: FormicReferenceKind;
    title: string;
    url: string | null;
    task: string | null;
    limits: string | null;
    basis: string;
    internal_only: number;
  }[];
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    url: r.url,
    task: r.task,
    limits: r.limits,
    basis: r.basis,
    internalOnly: Number(r.internal_only) === 1 || r.kind === "internal_customer",
  }));
}

function dedupeCi(xs: string[]): string[] {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = x.trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* Add or correct a contact / route                                    */
/* ------------------------------------------------------------------ */

const ROLE_CATEGORIES = ["packaging", "plant_ops", "engineering", "warehouse", "fulfillment", "receptionist", "executive", "other"] as const;
const PHONE_KINDS = ["direct", "switchboard", "corporate", "toll_free", "mobile", "unknown"] as const;
const ROUTE_TYPES = ["direct_line", "facility_switchboard", "company_line", "corporate_office", "referral", "email", "web_form"] as const;

export const upsertContactSchema = z
  .object({
    contactId: optId,
    fullName: optText(200),
    title: optText(200),
    targetRole: optText(200),
    roleCategory: z.enum(ROLE_CATEGORIES).nullish(),
    phone: optText(40),
    phoneKind: z.enum(PHONE_KINDS).nullish(),
    routeType: z.enum(ROUTE_TYPES).nullish(),
    email: optText(254),
    source: z.enum(["manual", "rep_confirmed", "call"]).nullish(),
    note: optText(1000),
  })
  .superRefine((v, ctx) => {
    if (!v.contactId && !v.fullName && !v.title && !v.targetRole && !v.phone && !v.email)
      ctx.addIssue({ code: "custom", path: ["fullName"], message: "Enter a name, role, phone or email" });
    if (v.phone && !parsePhone(v.phone)) ctx.addIssue({ code: "custom", path: ["phone"], message: "That phone number isn't valid" });
    if (v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email)) ctx.addIssue({ code: "custom", path: ["email"], message: "That email address isn't valid" });
    if (v.phone && v.routeType && (v.routeType === "email" || v.routeType === "web_form"))
      ctx.addIssue({ code: "custom", path: ["routeType"], message: "A phone number needs a phone route type" });
  });

function kindForRoute(t: RouteType | null | undefined, hasContact: boolean): PhoneKind {
  if (t === "direct_line") return "direct";
  if (t === "corporate_office") return "corporate";
  if (t === "facility_switchboard" || t === "referral" || t === "company_line") return "switchboard";
  return hasContact ? "direct" : "switchboard";
}

function routeForKind(k: PhoneKind): RouteType {
  if (k === "direct" || k === "mobile") return "direct_line";
  if (k === "corporate" || k === "toll_free") return "corporate_office";
  return "facility_switchboard";
}

/**
 * Create or correct a contact and/or route from the rep (manual, rep-confirmed, or learned on a call). Corrections
 * overwrite only the fields present in the request. Re-adding an exactly matching retired pairing reactivates it
 * (and the number, if it had been marked disconnected).
 */
export function upsertFacilityContact(db: DB, facilityId: string, body: UpsertContactRequest | unknown, now: Date): FacilityDetail {
  const req = parseWith(upsertContactSchema, body);
  const present = (k: string) => !!body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, k);
  const source = req.source ?? "manual";
  const provenance: Provenance = source === "call" ? "call" : "manual";
  const status: EvidenceStatus = source === "rep_confirmed" ? "rep_confirmed" : source === "call" ? "call_confirmed" : "hypothesis";
  const by = source === "rep_confirmed" ? "Rep-confirmed" : source === "call" ? `Learned on a call by ${sdrName()}` : `Entered by ${sdrName()}`;
  const ts = nowIso(now);
  const today = isoDate(now);
  const noteSuffix = req.note ? ` — ${req.note}` : "";

  db.transaction(() => {
    const f = getFacilityRow(db, facilityId);
    if (!f) throw notFound("Facility");
    const orgId = f.operator_org_id ?? f.brand_org_id ?? null;
    const orgIds = [f.operator_org_id, f.brand_org_id, f.parent_org_id].filter((x): x is string => !!x);

    /* ---------- contact ---------- */
    let contactId: string | null = null;
    if (req.contactId) {
      const c = db.prepare(`SELECT * FROM contacts WHERE id = ?`).get(req.contactId) as ContactRow | undefined;
      if (!c || !(c.facility_id === facilityId || (!c.facility_id && c.org_id && orgIds.includes(c.org_id))))
        throw badRequest("That contact doesn't belong to this facility");
      contactId = c.id;
      const guessed = guessRoleCategory(req.title ?? req.targetRole);
      const next = {
        full_name: present("fullName") ? req.fullName : c.full_name,
        title: present("title") ? req.title : c.title,
        target_role: present("targetRole") ? req.targetRole : c.target_role,
        // "other" is the form's default, not an opinion: a recognizable title wins.
        role_category: req.roleCategory && req.roleCategory !== "other" ? req.roleCategory : guessed !== "other" ? guessed : c.role_category,
        email: present("email") ? req.email : c.email,
      };
      if (!next.full_name && !next.title && !next.target_role) throw badRequest("A contact needs a name or a role");
      const key = contactKey({ facilityId: c.facility_id, orgId: c.org_id, fullName: next.full_name, targetRole: next.target_role, title: next.title });
      const clash = db.prepare(`SELECT id FROM contacts WHERE dedupe_key = ? AND id != ?`).get(key, c.id) as { id: string } | undefined;
      if (clash) throw conflict("Another contact at this facility already has that name or role");
      const changed =
        next.full_name !== c.full_name || next.title !== c.title || next.target_role !== c.target_role || next.role_category !== c.role_category || next.email !== c.email;
      if (changed) {
        db.prepare(
          `UPDATE contacts SET full_name = ?, title = ?, target_role = ?, role_category = ?, email = ?, email_status = CASE WHEN ? THEN ? ELSE email_status END,
             dedupe_key = ?, provenance = ?, updated_at = ? WHERE id = ?`,
        ).run(
          next.full_name,
          next.title,
          next.target_role,
          next.role_category,
          next.email,
          present("email") ? 1 : 0,
          source === "rep_confirmed" ? "rep_confirmed" : "unverified",
          key,
          strongerProvenance(c.provenance as Provenance, provenance),
          ts,
          c.id,
        );
        const label = contactLabel(next) ?? "contact";
        const evId = addEvidence(db, {
          subjectType: "contact",
          subjectId: c.id,
          field: next.full_name ? "contact_name" : "target_role",
          claim: `${by}: ${label}${noteSuffix}`,
          value: next.full_name ?? next.title ?? next.target_role,
          status,
          observedAt: ts,
          provenance,
        });
        db.prepare(`UPDATE contacts SET evidence_id = ? WHERE id = ?`).run(evId, c.id);
      }
    } else if (req.fullName || req.title || req.targetRole) {
      contactId = upsertContact(db, {
        facilityId,
        orgId,
        fullName: req.fullName,
        title: req.title,
        targetRole: req.targetRole ?? req.title,
        roleCategory: req.roleCategory && req.roleCategory !== "other" ? req.roleCategory : guessRoleCategory(req.title ?? req.targetRole),
        provenance,
        email: req.email,
        emailStatus: req.email ? (source === "rep_confirmed" ? "rep_confirmed" : "unverified") : null,
        notes: req.note,
      });
      const label = contactLabel({ full_name: req.fullName, title: req.title, target_role: req.targetRole }) ?? "contact";
      const evId = addEvidence(db, {
        subjectType: "contact",
        subjectId: contactId,
        field: req.fullName ? "contact_name" : "target_role",
        claim: `${by}: ${label}${noteSuffix}`,
        value: req.fullName ?? req.title ?? req.targetRole,
        status,
        observedAt: ts,
        provenance,
      });
      db.prepare(`UPDATE contacts SET evidence_id = COALESCE(evidence_id, ?) WHERE id = ?`).run(evId, contactId);
    }

    /* ---------- phone route ---------- */
    if (req.phone) {
      const parsed = parsePhone(req.phone)!;
      const kind: PhoneKind = req.phoneKind ?? kindForRoute(req.routeType, !!contactId);
      const routeType: RouteType = req.routeType ?? routeForKind(kind);
      const phoneId = upsertPhone(db, { raw: req.phone, kind, facilityId, orgId, provenance, sourceDate: today });
      if (!phoneId) throw badRequest("That phone number isn't valid");
      const who = contactId ? (contactLabel(db.prepare(`SELECT full_name, title, target_role FROM contacts WHERE id = ?`).get(contactId) as ContactRow) ?? "contact") : (f.display_name || f.name);
      const evId = addEvidence(db, {
        subjectType: "phone",
        subjectId: phoneId,
        field: "phone",
        claim: `${by}: ${ROUTE_TYPE_LABEL[routeType]} ${parsed.display} for ${who}${noteSuffix}`,
        value: parsed.e164,
        status,
        observedAt: ts,
        provenance,
      });
      const key = [facilityId, contactId ?? "", phoneId, "", ""].join("|");
      const existing = db.prepare(`SELECT id, status FROM contact_routes WHERE dedupe_key = ?`).get(key) as { id: string; status: string } | undefined;
      if (existing) {
        // Explicit re-add of the exact pairing: the rep says it works, so it comes back (with its number).
        if (existing.status === "retired") restoreRoute(db, existing.id, now);
        const explicitType = !!req.routeType || !!req.phoneKind;
        db.prepare(
          `UPDATE contact_routes SET route_type = CASE WHEN ? THEN ? ELSE route_type END, evidence_id = COALESCE(evidence_id, ?), updated_at = ? WHERE id = ?`,
        ).run(explicitType ? 1 : 0, routeType, evId, ts, existing.id);
        // The rep's type is a review decision: the routes pass (which re-judges a published route from its source) never
        // reverts it. The route keeps its documented origin and source; the rep's confirmation is its own evidence row.
        if (explicitType) storeRouteRetype(db, existing.id, routeType, req.note ?? null, ts);
      } else {
        upsertRoute(db, {
          facilityId,
          contactId,
          phoneId,
          routeType,
          label: source === "rep_confirmed" ? `${ROUTE_TYPE_LABEL[routeType]} (rep-confirmed)` : null,
          provenance,
          evidenceId: evId,
          sourceDate: today,
        });
      }
    }

    /* ---------- email route ---------- */
    if (req.email) {
      if (contactId) {
        db.prepare(`UPDATE contacts SET email = COALESCE(email, ?), updated_at = ? WHERE id = ?`).run(req.email, ts, contactId);
      }
      upsertRoute(db, { facilityId, contactId, email: req.email, routeType: "email", provenance, sourceDate: today });
    }

    audit(db, "facility", facilityId, "contact_upsert", { contactId, source, phone: !!req.phone, email: !!req.email });
  }).immediate();
  // A rep-entered contact or route confirms the site (identity rule I0) and changes the best route: re-check it.
  revalidateAfterWrite(db, now, { facilityIds: [facilityId] });

  return getFacilityDetail(db, facilityId, now);
}

/* ------------------------------------------------------------------ */
/* Route retire / restore                                              */
/* ------------------------------------------------------------------ */

export const updateRouteSchema = z.object({
  status: z.enum(["active", "retired"], { message: "Status must be active or retired" }),
  reason: z.enum(["wrong_person", "disconnected", "manual"]).nullish(),
});

export function updateRouteStatus(db: DB, routeId: string, body: UpdateRouteRequest | unknown, now: Date): RouteView {
  const req = parseWith(updateRouteSchema, body);
  const facilityId = db.transaction(() => {
    const r = db.prepare(`SELECT id, facility_id, phone_id, contact_id, status FROM contact_routes WHERE id = ?`).get(routeId) as
      | { id: string; facility_id: string; phone_id: string | null; contact_id: string | null; status: string }
      | undefined;
    if (!r) throw notFound("Route");
    if (req.status === "retired") {
      const reason = req.reason ?? "manual";
      if (reason === "disconnected") {
        if (!r.phone_id) throw badRequest("Only a phone route can be marked disconnected");
        retireNumber(db, r.phone_id, now);
      } else {
        retireRoute(db, r.id, reason, now);
      }
      audit(db, "route", r.id, "retire", { reason });
    } else {
      restoreRoute(db, r.id, now);
      audit(db, "route", r.id, "restore", {});
    }
    return r.facility_id;
  }).immediate();
  const view = routeViews(db, facilityId).find((x) => x.id === routeId);
  if (!view) throw notFound("Route");
  return view;
}

/* ------------------------------------------------------------------ */
/* Account do-not-contact                                              */
/* ------------------------------------------------------------------ */

export const dncSchema = z.object({
  dnc: z.boolean({ message: "dnc must be true or false" }),
  reason: optText(1000),
});

export function setOrganizationDnc(db: DB, orgId: string, body: DncRequest | unknown, now: Date): { ok: true; orgId: string; dnc: boolean } {
  const req = parseWith(dncSchema, body);
  const ts = nowIso(now);
  db.transaction(() => {
    if (!db.prepare(`SELECT 1 FROM organizations WHERE id = ?`).get(orgId)) throw notFound("Organization");
    if (req.dnc) {
      db.prepare(`UPDATE organizations SET dnc = 1, dnc_reason = COALESCE(?, dnc_reason, 'Do not contact'), dnc_at = COALESCE(dnc_at, ?), updated_at = ? WHERE id = ?`).run(
        req.reason,
        ts,
        ts,
        orgId,
      );
    } else {
      db.prepare(`UPDATE organizations SET dnc = 0, dnc_reason = NULL, dnc_at = NULL, updated_at = ? WHERE id = ?`).run(ts, orgId);
    }
    audit(db, "organization", orgId, "dnc", { dnc: req.dnc, reason: req.reason });
  }).immediate();
  return { ok: true, orgId, dnc: req.dnc };
}

/* ------------------------------------------------------------------ */
/* Dial log                                                            */
/* ------------------------------------------------------------------ */

export const dialSchema = z.object({
  facilityId: idStr,
  routeId: optId,
  phoneId: optId,
  contactId: optId,
  method: z.enum(["tel_link", "copy"], { message: "method must be tel_link or copy" }),
});

/** Log that the dialer was opened or the number copied. This is NOT a call attempt. */
export function logDial(db: DB, body: DialRequest | unknown, now: Date): DialResponse {
  const req = parseWith(dialSchema, body);
  return db.transaction(() => {
    if (!db.prepare(`SELECT 1 FROM facilities WHERE id = ?`).get(req.facilityId)) throw notFound("Facility");
    if (facilityDnc(db, req.facilityId)) throw conflict("This account is marked do-not-contact");
    let phoneId = req.phoneId;
    let contactId = req.contactId;
    if (req.routeId) {
      const r = db.prepare(`SELECT facility_id, phone_id, contact_id FROM contact_routes WHERE id = ?`).get(req.routeId) as
        | { facility_id: string; phone_id: string | null; contact_id: string | null }
        | undefined;
      if (!r || r.facility_id !== req.facilityId) throw badRequest("That route doesn't belong to this facility");
      phoneId = phoneId ?? r.phone_id;
      contactId = contactId ?? r.contact_id;
    }
    let uri: string | null = null;
    if (phoneId) {
      const p = db.prepare(`SELECT e164, NULLIF(extension, '') AS extension, status FROM phone_numbers WHERE id = ?`).get(phoneId) as
        | { e164: string; extension: string | null; status: string }
        | undefined;
      if (!p) throw badRequest("Unknown phone number");
      if (p.status === "disconnected") throw conflict("This number is marked disconnected");
      uri = telUri(p.e164, p.extension);
    }
    const id = newId("dial");
    db.prepare(
      `INSERT INTO dial_events (id, facility_id, contact_id, route_id, phone_id, method, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, req.facilityId, contactId ?? null, req.routeId ?? null, phoneId ?? null, req.method, nowIso(now));
    return { id, telUri: uri };
  }).immediate();
}
