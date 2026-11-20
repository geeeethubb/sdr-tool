/** Value parsers for imported CRM rows: dates, outcomes, customer flags, phone types, roles, addresses. */
import type { CallOutcome, PhoneKind, RoleCategory, RouteType } from "../types";
import { CALL_OUTCOMES } from "../types";
import { zonedLocalToUtc } from "../util/time";
import { stateAbbr } from "./states";

/* ------------------------------------------------------------------ */
/* Dates                                                               */
/* ------------------------------------------------------------------ */

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function validYmd(y: number, m: number, d: number): boolean {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Parse an imported date. Returns the absolute instant; a date without a time is taken as noon in `timeZone`
 * so it never shifts to the previous day. US month/day order. Unparseable -> null.
 */
export function parseImportDate(input: string | null | undefined, timeZone = "America/Los_Angeles"): Date | null {
  if (!input) return null;
  const s = input.trim();
  if (!s) return null;
  let y: number, m: number, d: number;
  let hh = 12;
  let mi = 0;
  let mt: RegExpMatchArray | null;
  if ((mt = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i))) {
    y = Number(mt[1]);
    m = Number(mt[2]);
    d = Number(mt[3]);
    if (mt[4] !== undefined && mt[7]) {
      const abs = new Date(s.replace(" ", "T"));
      return Number.isNaN(abs.getTime()) ? null : abs;
    }
    if (mt[4] !== undefined) {
      hh = Number(mt[4]);
      mi = Number(mt[5]);
    }
  } else if ((mt = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]\.?m\.?)?)?$/i))) {
    m = Number(mt[1]);
    d = Number(mt[2]);
    y = Number(mt[3]);
    if (y < 100) y += 2000;
    if (mt[4] !== undefined) {
      hh = Number(mt[4]);
      mi = Number(mt[5]);
      const ap = mt[6]?.toLowerCase().replace(/\./g, "");
      if (ap === "pm" && hh < 12) hh += 12;
      if (ap === "am" && hh === 12) hh = 0;
    }
  } else if ((mt = s.match(/^(?:[a-z]{3,9},?\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i))) {
    const mon = MONTHS[mt[1].toLowerCase().slice(0, mt[1].toLowerCase().startsWith("sept") ? 4 : 3)];
    if (!mon) return null;
    m = mon;
    d = Number(mt[2]);
    y = Number(mt[3]);
  } else if ((mt = s.match(/^(\d{5})(?:\.\d+)?$/))) {
    // Excel serial day number (1900 date system).
    const serial = Number(mt[1]);
    if (serial < 32874 || serial > 73051) return null; // 1990-01-01 .. 2099-12-31
    const dt = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
    y = dt.getUTCFullYear();
    m = dt.getUTCMonth() + 1;
    d = dt.getUTCDate();
  } else {
    return null;
  }
  if (!validYmd(y, m, d) || hh > 23 || mi > 59) return null;
  try {
    return zonedLocalToUtc(`${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mi)}`, timeZone);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Outcomes                                                            */
/* ------------------------------------------------------------------ */

/** Most informative first: a note that mentions several outcomes maps to the furthest step reached. */
const OUTCOME_PATTERNS: [CallOutcome, RegExp][] = [
  ["meeting_booked", /\b(meeting|demo|appointment|appt|site visit)s?\b.*\b(booked|set|scheduled|confirmed)\b|\b(booked|set|scheduled)\b.*\b(meeting|demo|appointment)\b|^(meeting|meeting booked|demo booked)$/],
  ["disqualified", /\b(disqualified|dq|dqd|not a fit|no fit|bad fit|not interested|unqualified|no need)\b/],
  ["referral", /\b(referral|referred)\b/],
  ["callback_agreed", /\b(call ?back|call-back|cb)\b/],
  ["gatekeeper", /\b(gatekeeper|gate keeper|receptionist|front desk|screened|switchboard)\b/],
  ["live_conversation", /\b(live conversation|conversation|spoke (with|to)|talked (with|to)|connected|reached (the )?(dm|decision maker|contact|him|her|them))\b/],
  ["wrong_number", /\b(wrong (number|no|person)|bad number|disconnected|not in service|invalid number|number not working)\b/],
  ["voicemail", /\b(voicemail|voice mail|vm|lvm|left (a )?(message|msg|vm|voicemail))\b/],
  ["no_answer", /\b(no answer|noanswer|no response|didnt answer|did not answer|rang out|unanswered|no pickup|no pick up)\b/],
];

/**
 * "No answer - call back" / "LVM - call back next week": the call back is the SDR's own intention, not a callback
 * the prospect agreed to. When a no-pickup phrase is present, the voicemail / no-answer patterns decide instead.
 */
const NO_PICKUP_RE =
  /\b(no answer|noanswer|no response|didnt answer|did not answer|rang out|unanswered|no pickup|no pick up|voicemail|voice mail|vm|lvm|left (a )?(message|msg|vm|voicemail))\b/;

/**
 * Map an imported outcome label to one of the nine call outcomes. Only short, clear labels map; anything else
 * (long free text, unrecognized wording) returns null and the row is kept as a facility note instead.
 */
export function mapOutcome(input: string | null | undefined): CallOutcome | null {
  if (!input) return null;
  const raw = input.trim();
  if (!raw || raw.length > 80) return null;
  const s = raw
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!s) return null;
  for (const o of CALL_OUTCOMES) {
    if (s === o.value.replace(/_/g, " ") || s === o.label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()) return o.value;
  }
  const negatedVm = /\bno (vm|voicemail|message)\b/.test(s);
  for (const [outcome, re] of OUTCOME_PATTERNS) {
    if (outcome === "voicemail" && negatedVm) continue;
    if (outcome === "callback_agreed" && NO_PICKUP_RE.test(s)) continue;
    if (re.test(s)) return outcome;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* CRM relationship flags                                              */
/* ------------------------------------------------------------------ */

const NEGATED_CUSTOMER = /\b(former|ex|past|previous|churned|lost|inactive|cancel+ed|not( a)?|non|no longer( a)?)[\s-]*customers?\b/i;
const YES = /^(y|yes|true|1|x|✓|✔)$/i;

/**
 * Does this CRM row describe an existing Formic customer? The Customer sites tab does unless its type/status says
 * otherwise; any tab does when a Type/Status column contains "customer" (not "former customer" etc.) or a
 * customer-flag column says yes.
 */
export function isCustomerRow(
  tab: string,
  typeText: string | null | undefined,
  flagColumns: { header: string; value: string }[] = [],
): boolean {
  const t = (typeText ?? "").trim();
  if (t && NEGATED_CUSTOMER.test(t)) return false;
  if (/\bcustomers?\b/i.test(t)) return true;
  for (const f of flagColumns) {
    if (/customer/i.test(f.header) && YES.test(f.value.trim())) return true;
  }
  if (tab === "customer_sites") return !/\b(prospect|lead|target)s?\b/i.test(t);
  return false;
}

/** Explicit prospect rows (only ever applied to orgs present in the import whose status is still unknown). */
export function isProspectRow(typeText: string | null | undefined): boolean {
  const t = (typeText ?? "").trim();
  return !!t && /\bprospects?\b/i.test(t) && !/\bcustomers?\b/i.test(t.replace(NEGATED_CUSTOMER, ""));
}

/* ------------------------------------------------------------------ */
/* Phones and roles                                                    */
/* ------------------------------------------------------------------ */

export interface PhoneClass {
  kind: PhoneKind | undefined;
  routeType: RouteType;
  /** Attach the route to the row's contact (direct/mobile lines) instead of the facility. */
  personal: boolean;
  label: string;
}

/** Classify an imported number from a type column (or the header it came from). Unstated types stay generic. */
export function classifyPhone(typeText: string | null | undefined, headerHint = ""): PhoneClass {
  const t = `${typeText ?? ""} ${headerHint}`.toLowerCase();
  if (/\b(mobile|cell)\b/.test(t)) return { kind: "mobile", routeType: "direct_line", personal: true, label: "Mobile (imported)" };
  if (/\bdirect\b/.test(t)) return { kind: "direct", routeType: "direct_line", personal: true, label: "Direct line (imported)" };
  if (/\btoll[\s-]?free\b|\b8(00|33|44|55|66|77|88)\b/.test(t)) return { kind: "toll_free", routeType: "corporate_office", personal: false, label: "Toll-free (imported)" };
  if (/\b(corporate|hq|headquarters|head office|corp)\b/.test(t)) return { kind: "corporate", routeType: "corporate_office", personal: false, label: "Corporate office (imported)" };
  if (/\b(main|switchboard|office|reception|front desk|plant|site|facility|general)\b/.test(t))
    return { kind: "switchboard", routeType: "facility_switchboard", personal: false, label: "Main line (imported)" };
  return { kind: undefined, routeType: "facility_switchboard", personal: false, label: "Imported number (type not stated)" };
}

export function classifyRole(title: string | null | undefined): RoleCategory {
  const t = (title ?? "").toLowerCase();
  if (!t) return "other";
  if (/packag/.test(t)) return "packaging";
  if (/engineer/.test(t)) return "engineering";
  if (/fulfil/.test(t)) return "fulfillment";
  if (/warehouse|shipping|receiving|logistics|distribution|dispatch/.test(t)) return "warehouse";
  if (/reception|front desk|switchboard|office manager|operator\b/.test(t)) return "receptionist";
  if (/plant|operations|\bops\b|production|manufacturing|general manager|supervisor|maintenance|quality/.test(t)) return "plant_ops";
  if (/\b(ceo|coo|cfo|cto|president|owner|founder|chief|vp|vice president|director|partner)\b/.test(t)) return "executive";
  return "other";
}

/* ------------------------------------------------------------------ */
/* Addresses, URLs, emails                                             */
/* ------------------------------------------------------------------ */

export interface AddressParts {
  line: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
}

/** Normalize a ZIP: keep ZIP+4, restore a leading zero Excel dropped. */
export function normalizeZip(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim();
  const m = s.match(/^(\d{3,5})(?:-(\d{4}))?$/);
  if (!m) return null;
  const five = m[1].padStart(5, "0");
  return m[2] ? `${five}-${m[2]}` : five;
}

/**
 * Split a one-cell address ("6355 Hollis St, Emeryville, CA 94608") when the sheet has no separate
 * city/state/ZIP columns. Explicit columns always win.
 */
export function splitAddress(address: string | null | undefined, explicit: Partial<AddressParts>): AddressParts {
  const out: AddressParts = {
    line: address?.trim() || null,
    city: explicit.city?.trim() || null,
    state: stateAbbr(explicit.state) ?? (explicit.state?.trim() || null),
    zip: normalizeZip(explicit.zip),
  };
  if (!out.line) return out;
  const m = out.line.match(/^(.+?),\s*([^,]+?),\s*([A-Za-z .]{2,20}?)\.?\s*(\d{5}(?:-\d{4})?)?\s*(?:,\s*(?:USA|US|United States))?$/i);
  if (m && stateAbbr(m[3])) {
    out.line = m[1].trim();
    out.city = out.city ?? m[2].trim();
    out.state = out.state ?? stateAbbr(m[3]);
    out.zip = out.zip ?? normalizeZip(m[4]);
  }
  return out;
}

/** An http(s) URL from imported text, or null. */
export function httpUrl(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim();
  const candidate = /^https?:\/\//i.test(s) ? s : /^www\./i.test(s) ? `https://${s}` : null;
  if (!candidate) return null;
  try {
    const u = new URL(candidate);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function cleanEmail(input: string | null | undefined): string | null {
  if (!input) return null;
  const s = input.trim().replace(/^mailto:/i, "").toLowerCase();
  return /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}

const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "aol.com", "icloud.com",
  "me.com", "mac.com", "comcast.net", "sbcglobal.net", "att.net", "verizon.net", "proton.me", "protonmail.com", "gmx.com", "ymail.com",
]);

/** Company domain from an email address (free-mail domains excluded). */
export function emailDomain(email: string | null | undefined): string | null {
  const e = cleanEmail(email);
  if (!e) return null;
  const d = e.split("@")[1];
  return FREEMAIL.has(d) ? null : d;
}
