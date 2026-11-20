/**
 * Pure model for "Add or correct contact" and route display on the facility detail (no React, unit-tested).
 * Nothing here invents data: blank inputs stay blank; the server normalizes and dedupes.
 */
import type { ContactView, FacilityDetail, RouteView, UpsertContactRequest } from "@/lib/api-types";
import { ROUTE_TYPE_LABEL, type PhoneKind, type RoleCategory, type RouteType } from "@/lib/types";
import { parsePhone } from "@/lib/util/phone";
import { PHONE_KIND_LABEL, PROVENANCE_LABEL, ROUTE_BASIS_LABEL } from "@/lib/client/vocabulary";

export interface ContactFormState {
  contactId: string; // "" = new contact
  fullName: string;
  title: string;
  targetRole: string;
  roleCategory: RoleCategory;
  phone: string;
  phoneKind: PhoneKind;
  email: string;
  source: "manual" | "rep_confirmed" | "call";
  note: string;
}

export const ROLE_CATEGORY_LABEL: Record<RoleCategory, string> = {
  packaging: "Packaging",
  plant_ops: "Plant operations",
  engineering: "Engineering",
  warehouse: "Warehouse",
  fulfillment: "Fulfillment",
  receptionist: "Receptionist / switchboard",
  executive: "Executive",
  other: "Other",
};

/** The vocabulary map itself (src/lib/client/vocabulary.ts), re-exported for existing importers. */
export { PHONE_KIND_LABEL };

/** Where the rep got a contact (form choice, first person); the shared words come from the vocabulary. */
export const SOURCE_LABEL: Record<ContactFormState["source"], string> = {
  manual: "Entered by me",
  rep_confirmed: ROUTE_BASIS_LABEL.rep_confirmed,
  call: PROVENANCE_LABEL.call,
};

export function emptyContactForm(): ContactFormState {
  return {
    contactId: "",
    fullName: "",
    title: "",
    targetRole: "",
    roleCategory: "other",
    phone: "",
    phoneKind: "switchboard",
    email: "",
    source: "manual",
    note: "",
  };
}

/** Pre-fill the form from an existing contact to correct it. Phone stays blank unless the rep enters a new one. */
export function formFromContact(c: ContactView): ContactFormState {
  return {
    ...emptyContactForm(),
    contactId: c.id,
    fullName: c.fullName ?? "",
    title: c.title ?? "",
    targetRole: c.targetRole ?? "",
    roleCategory: c.roleCategory,
    email: c.email ?? "",
  };
}

export function routeTypeForPhoneKind(kind: PhoneKind): RouteType {
  switch (kind) {
    case "direct":
    case "mobile":
      return "direct_line";
    case "corporate":
    case "toll_free":
      return "corporate_office";
    case "switchboard":
    case "unknown":
    default:
      return "facility_switchboard";
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type ContactFormErrors = Partial<Record<"fullName" | "phone" | "email" | "form", string>>;

/** Validate and build the POST body. Returns errors when nothing usable was entered or a value is malformed. */
export function buildContactRequest(f: ContactFormState): { body: UpsertContactRequest | null; errors: ContactFormErrors } {
  const errors: ContactFormErrors = {};
  const t = (s: string) => s.trim().replace(/\s+/g, " ");
  const fullName = t(f.fullName);
  const title = t(f.title);
  const targetRole = t(f.targetRole);
  const phone = f.phone.trim();
  const email = f.email.trim();
  const note = f.note.trim();

  if (phone && !parsePhone(phone)) errors.phone = "Enter a 10-digit US phone number (extension optional).";
  if (email && !EMAIL_RE.test(email)) errors.email = "Enter a valid email address.";
  if (!f.contactId && !fullName && !title && !targetRole && !phone && !email) {
    errors.form = "Enter a name, role, phone or email.";
  }
  if (Object.keys(errors).length) return { body: null, errors };

  const body: UpsertContactRequest = { source: f.source, roleCategory: f.roleCategory };
  if (f.contactId) body.contactId = f.contactId;
  // For corrections, send blanks as null only for fields the rep cleared; for new contacts omit blanks.
  if (fullName) body.fullName = fullName;
  else if (f.contactId) body.fullName = null;
  if (title) body.title = title;
  else if (f.contactId) body.title = null;
  if (targetRole) body.targetRole = targetRole;
  else if (f.contactId) body.targetRole = null;
  if (phone) {
    body.phone = phone;
    body.phoneKind = f.phoneKind;
    body.routeType = routeTypeForPhoneKind(f.phoneKind);
  }
  if (email) {
    body.email = email;
    if (!phone) body.routeType = "email";
  }
  if (note) body.note = note;
  return { body, errors };
}

/** Display label for a contact: name, else title, else target role ("Packaging lead"), never invented. */
export function contactLabel(c: Pick<ContactView, "fullName" | "title" | "targetRole">): string {
  if (c.fullName && c.title) return `${c.fullName} · ${c.title}`;
  return c.fullName ?? c.title ?? c.targetRole ?? "Unnamed contact";
}

export const RETIRE_REASON_LABEL: Record<"wrong_person" | "disconnected" | "manual", string> = {
  wrong_person: "Wrong person",
  disconnected: "Number disconnected",
  manual: "Retired manually",
};

export function retiredReasonLabel(reason: string | null): string {
  if (!reason) return "Retired";
  return (RETIRE_REASON_LABEL as Record<string, string>)[reason] ?? reason;
}

/** Any retired route can be restored (e.g. a mistaken retirement). */
export function canRestore(r: RouteView): boolean {
  return r.status === "retired";
}

/** Restoring a route whose number was confirmed disconnected brings the number back for every contact. */
export function restoreAffectsEveryone(r: RouteView): boolean {
  return r.status === "retired" && (r.phone?.status === "disconnected" || r.retiredReason === "disconnected");
}

/** Map server validation issues ({ path: ["phone"], message }) onto the form's fields. */
export function serverContactErrors(details: unknown, fallback: string): ContactFormErrors {
  const out: ContactFormErrors = {};
  for (const raw of Array.isArray(details) ? details : []) {
    if (!raw || typeof raw !== "object") continue;
    const { path, message } = raw as { path?: unknown; message?: unknown };
    const head: unknown = Array.isArray(path) ? path[0] : undefined;
    const msg = typeof message === "string" ? message : "Invalid value";
    if (head === "phone" || head === "email" || head === "fullName") out[head as "phone" | "email" | "fullName"] = msg;
    else out.form = out.form ? `${out.form} ${msg}` : msg;
  }
  if (!Object.keys(out).length) out.form = fallback;
  return out;
}

/** Routes for one contact (or facility-level routes for contactId null): active first, then retired. */
export function routesFor(detail: Pick<FacilityDetail, "routes" | "contacts">, contactId: string | null): RouteView[] {
  const fromContact = contactId ? detail.contacts.find((c) => c.id === contactId)?.routes ?? [] : [];
  const fromFacility = detail.routes.filter((r) => r.contactId === contactId);
  const byId = new Map<string, RouteView>();
  for (const r of [...fromContact, ...fromFacility]) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) => (a.status === b.status ? 0 : a.status === "active" ? -1 : 1));
}

type RouteParts = Pick<RouteView, "routeType" | "label" | "phone"> & Partial<Pick<RouteView, "routeTypeOriginal">>;

/** True when `label` is `word`, or starts with it followed by a non-word character ("Switchboard — ask for Dana"). */
function startsWithWord(label: string, word: string): boolean {
  const l = label.trim().toLowerCase();
  const w = word.toLowerCase();
  return l === w || (l.startsWith(w) && !/[a-z0-9]/.test(l.charAt(w.length)));
}

/**
 * The phone kind beside a route only when it adds something: "Facility switchboard · Switchboard" says the same
 * thing twice, and "Referral · Switchboard · Switchboard — ask for Dana" repeats the start of the route's own label.
 * A company line already says what a switchboard, toll-free or corporate number is (a general company number), and a
 * route the review re-typed keeps the phone kind of its old type: neither shows the stored kind ("Company line ·
 * Switchboard" would bring back the plant-switchboard claim the review removed).
 */
export function phoneKindToShow(r: RouteParts): string | null {
  const k = r.phone?.kind;
  if (!k || k === "unknown") return null;
  if (r.routeTypeOriginal && r.routeTypeOriginal !== r.routeType) return null;
  const impliedByType =
    (r.routeType === "facility_switchboard" && k === "switchboard") ||
    (r.routeType === "direct_line" && k === "direct") ||
    (r.routeType === "company_line" && (k === "switchboard" || k === "toll_free" || k === "corporate")) ||
    (r.routeType === "corporate_office" && (k === "corporate" || k === "toll_free"));
  if (impliedByType) return null;
  const kind = PHONE_KIND_LABEL[k];
  if (!kind) return null;
  return r.label && startsWithWord(r.label, kind) ? null : kind;
}

/**
 * A route's label only when it says more than the route type: scraped labels such as "Phone" (from "Phone: (510) …")
 * name nothing beside the number.
 */
export function routeLabelToShow(r: RouteParts): string | null {
  const label = (r.label ?? "").trim();
  if (!label) return null;
  const n = label.toLowerCase().replace(/[\s:.#-]+$/, "");
  const generic = new Set(["phone", "phone number", "tel", "telephone", "call", (ROUTE_TYPE_LABEL[r.routeType] ?? "").toLowerCase()]);
  if (r.phone) generic.add((PHONE_KIND_LABEL[r.phone.kind] ?? "").toLowerCase());
  return generic.has(n) ? null : label;
}

/** Organization the DNC flag applies to: the operator, else the brand, else the parent. */
export function dncOrgId(f: Pick<FacilityDetail["facility"], "operatorOrgId" | "brandOrgId" | "parentOrgId">): string | null {
  return f.operatorOrgId ?? f.brandOrgId ?? f.parentOrgId ?? null;
}
