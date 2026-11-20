/**
 * Shared helpers for the calls area (queue, outcomes, facility detail, handoffs): SDR identity, short time
 * formatting in a record's own zone, role guessing, small row loaders and zod body parsing.
 * Nothing here invents data; every phrase is assembled from stored records.
 */
import { z, ZodError, type ZodType } from "zod";
import type { DB } from "../db";
import { parseJson } from "../db";
import { badRequest } from "../http";
import type { BriefContent, CallOutcome, FacilityType, RoleCategory } from "../types";
import { CALL_OUTCOMES } from "../types";
import { parsePhone } from "../util/phone";
import { utcToZonedLocal, zoneAbbrev } from "../util/time";

/* ------------------------------------------------------------------ */
/* SDR identity                                                        */
/* ------------------------------------------------------------------ */

export function sdrName(env: NodeJS.ProcessEnv = process.env): string {
  return env.SDR_NAME?.trim() || "Nick";
}

/** Callback number spoken in voicemail scripts, only when configured and valid. */
export function sdrCallbackNumber(env: NodeJS.ProcessEnv = process.env): string | null {
  return parsePhone(env.SDR_CALLBACK_NUMBER ?? null)?.display ?? null;
}

export const LEAD_SOURCE = "SDR outbound — Formic SDR Workbench";

/* ------------------------------------------------------------------ */
/* Outcomes                                                            */
/* ------------------------------------------------------------------ */

export const OUTCOME_VALUES = CALL_OUTCOMES.map((o) => o.value) as [CallOutcome, ...CallOutcome[]];

export function outcomeLabel(o: CallOutcome): string {
  return CALL_OUTCOMES.find((x) => x.value === o)?.label ?? o;
}

export function reachedPerson(o: CallOutcome): boolean {
  return CALL_OUTCOMES.find((x) => x.value === o)?.reachedPerson ?? false;
}

/** Outcomes where the rep actually talked with the person they asked for (a gatekeeper alone does not count). */
export const CONVERSATION_OUTCOMES = new Set<CallOutcome>([
  "live_conversation",
  "referral",
  "callback_agreed",
  "meeting_booked",
  "disqualified",
]);

/** Outcomes where nobody picked up; a follow-up saved with these is the rep's own reminder, not an agreed one. */
export const NO_PICKUP_OUTCOMES = new Set<CallOutcome>(["no_answer", "voicemail"]);

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

/** "Fulfillment lead" -> "fulfillment lead"; acronyms ("VP Ops") are left alone. */
export function lowerFirst(s: string): string {
  return /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
}

export function upperFirst(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function clean(s: string | null | undefined): string | null {
  if (s == null) return null;
  const t = s.replace(/\s+/g, " ").trim();
  return t ? t : null;
}

/** Strip trailing punctuation so a fragment can be embedded mid-sentence. */
export function fragment(s: string): string {
  return s.replace(/[\s.;:!?,]+$/u, "");
}

/** Guess a role category from a free-text title. Unknown stays "other". */
export function guessRoleCategory(title: string | null | undefined): RoleCategory {
  const t = (title ?? "").toLowerCase();
  if (!t.trim()) return "other";
  if (/packag|packing|co-?pack|line lead/.test(t)) return "packaging";
  if (/fulfil|kitting|order/.test(t)) return "fulfillment";
  if (/warehouse|shipping|receiving|logistic|dock|distribution|inventory/.test(t)) return "warehouse";
  if (/engineer|maintenance|automation|technical/.test(t)) return "engineering";
  if (/plant|production|operations|\bops\b|manufactur|supervisor|shift|foreman/.test(t)) return "plant_ops";
  if (/recept|front desk|switchboard|office manager|admin|assistant/.test(t)) return "receptionist";
  if (/\bceo\b|\bcoo\b|\bcfo\b|president|owner|founder|\bvp\b|vice president|chief|director|general manager|\bgm\b/.test(t))
    return "executive";
  return "other";
}

/* ------------------------------------------------------------------ */
/* Time formatting (always in the record's own zone)                   */
/* ------------------------------------------------------------------ */

const NBSP = /[  ]/g;

/** "PST"/"PDT" -> "PT", "EST" -> "ET"; other zones keep their short name. */
export function shortZone(timeZone: string, at: Date): string {
  const a = zoneAbbrev(timeZone, at);
  if (/^[PMCE][SD]T$/.test(a)) return `${a[0]}T`;
  if (/^AK[SD]T$/.test(a)) return "AKT";
  if (/^H[SD]T$/.test(a)) return "HT";
  return a;
}

/** "10:00 AM PT" */
export function fmtClock(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const t = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(d).replace(NBSP, " ");
  return `${t} ${shortZone(timeZone, d)}`;
}

/** "Nov 12" in the zone. */
export function fmtMonthDay(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(d).replace(NBSP, " ");
}

/** "Nov 12, 2026" in the zone. */
export function fmtFullDate(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" }).format(d).replace(NBSP, " ");
}

/** "Thu" in the zone. */
export function fmtWeekdayShort(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(d);
}

/** "Thursday" in the zone. */
export function fmtWeekdayLong(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long" }).format(d);
}

/** Local calendar date "YYYY-MM-DD" of an instant in a zone. */
export function localDate(iso: string | Date, timeZone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return utcToZonedLocal(d, timeZone).slice(0, 10);
}

/** Local "YYYY-MM-DDTHH:mm" with a real calendar date and clock time. */
export const LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export function isValidLocalDateTime(s: string): boolean {
  const m = s.match(LOCAL_DATETIME_RE);
  if (!m) return false;
  const [, y, mo, d, h, mi] = m.map(Number) as unknown as number[];
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isValidIso(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(new Date(s).getTime());
}

/* ------------------------------------------------------------------ */
/* Request parsing                                                     */
/* ------------------------------------------------------------------ */

/** Optional single-line text: trimmed, whitespace collapsed, blank -> null. */
export const optText = (max: number) =>
  z
    .string()
    .max(max, `Keep this under ${max} characters`)
    .nullish()
    .transform((v) => clean(v ?? null));

/** Optional multi-line notes: trimmed (line breaks kept), blank -> null. */
export const optNotes = (max: number) =>
  z
    .string()
    .max(max, `Keep notes under ${max} characters`)
    .nullish()
    .transform((v) => (v == null ? null : v.trim() || null));

export const idStr = z.string().trim().min(1, "Missing id").max(200);
export const optId = idStr.nullish().transform((v) => v ?? null);

/** Validate an already-decoded body; zod issues become a 400 with the first human-readable message. */
export function parseWith<T>(schema: ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (r.success) return r.data;
  throw zodToBadRequest(r.error);
}

export function zodToBadRequest(e: ZodError) {
  const first = e.issues[0];
  const msg = first?.message && !/^Invalid input/.test(first.message) ? first.message : "Invalid request";
  const where = first?.path?.length ? ` (${first.path.join(".")})` : "";
  return badRequest(msg === "Invalid request" ? `${msg}${where}` : msg, e.issues);
}

/** Read a JSON body (empty body = {}) and validate it. */
export async function readBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const text = await req.text();
  let body: unknown = {};
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      throw badRequest("Request body must be JSON");
    }
  }
  return parseWith(schema, body);
}

/* ------------------------------------------------------------------ */
/* Row loaders                                                         */
/* ------------------------------------------------------------------ */

export interface ContactRow {
  id: string;
  facility_id: string | null;
  org_id: string | null;
  full_name: string | null;
  title: string | null;
  target_role: string | null;
  role_category: RoleCategory;
  status: "active" | "left_company" | "retired";
  provenance: string;
  evidence_id: string | null;
  referred_by_contact_id: string | null;
  referred_by_text: string | null;
  referral_activity_id: string | null;
  email: string | null;
  created_at: string;
  /** Name review (credibility pass): ok | first_name_only | role_only | needs_review | rejected. */
  name_status?: string | null;
  suggested_name?: string | null;
}

/** "Dana — Fulfillment lead", "Fulfillment lead", or null. */
export function contactLabel(c: Pick<ContactRow, "full_name" | "title" | "target_role"> | null | undefined): string | null {
  if (!c) return null;
  if (c.full_name) return [c.full_name, c.title ?? c.target_role].filter(Boolean).join(" — ");
  return c.target_role ?? c.title ?? null;
}

/** "Dana (fulfillment lead)", "the fulfillment lead" (when sentenceStart=false) — for one-sentence reasons. */
export function contactPhrase(c: Pick<ContactRow, "full_name" | "title" | "target_role"> | null | undefined): string | null {
  if (!c) return null;
  const role = c.title ?? c.target_role;
  if (c.full_name) return role ? `${c.full_name} (${lowerFirst(role)})` : c.full_name;
  if (role) return `the ${lowerFirst(role)}`;
  return null;
}

export function chunk<T>(xs: T[], n = 400): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

export function placeholders(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

/** Run an IN-list query in chunks and concatenate the rows. */
export function queryIn<R>(db: DB, sql: (ph: string) => string, ids: string[], ...pre: unknown[]): R[] {
  const uniq = [...new Set(ids.filter(Boolean))];
  const out: R[] = [];
  for (const part of chunk(uniq)) {
    out.push(...(db.prepare(sql(placeholders(part.length))).all(...pre, ...part) as R[]));
  }
  return out;
}

export interface BriefRef {
  id: string;
  facilityId: string;
  query: string;
  content: BriefContent | null;
  updatedAt: string;
}

/** Latest brief per facility (by updated_at). */
export function latestBriefs(db: DB, facilityIds: string[]): Map<string, BriefRef> {
  const rows = queryIn<{ id: string; facility_id: string; query: string; content_json: string; updated_at: string }>(
    db,
    (ph) =>
      `SELECT id, facility_id, query, content_json, updated_at FROM briefs WHERE facility_id IN (${ph})
       ORDER BY updated_at DESC, created_at DESC, id`,
    facilityIds,
  );
  const out = new Map<string, BriefRef>();
  for (const r of rows) {
    if (out.has(r.facility_id)) continue;
    out.set(r.facility_id, {
      id: r.id,
      facilityId: r.facility_id,
      query: r.query,
      content: parseJson<BriefContent | null>(r.content_json, null),
      updatedAt: r.updated_at,
    });
  }
  return out;
}

/**
 * Every stored research question per facility (evidence field "question"), newest first. Callers pass the list to
 * questions.chooseQuestion, where the first one that presupposes nothing unconfirmed wins (decision 6).
 */
export function storedQuestions(db: DB, facilityIds: string[]): Map<string, string[]> {
  const rows = queryIn<{ subject_id: string; value: string | null; claim: string }>(
    db,
    (ph) =>
      `SELECT subject_id, value, claim FROM evidence WHERE subject_type = 'facility' AND field = 'question' AND subject_id IN (${ph})
       ORDER BY observed_at DESC, created_at DESC`,
    facilityIds,
  );
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const q = clean(r.value) ?? clean(r.claim);
    if (!q) continue;
    const list = out.get(r.subject_id) ?? [];
    if (!list.includes(q)) list.push(q);
    out.set(r.subject_id, list);
  }
  return out;
}

export interface TagRow {
  facility_id: string;
  kind: "product" | "pack_format" | "work_step" | "process";
  value: string;
  status: string;
}

export function tagsFor(db: DB, facilityIds: string[]): Map<string, TagRow[]> {
  const rows = queryIn<TagRow>(
    db,
    (ph) => `SELECT facility_id, kind, value, status FROM facility_tags WHERE facility_id IN (${ph}) ORDER BY created_at, kind, value`,
    facilityIds,
  );
  const out = new Map<string, TagRow[]>();
  for (const r of rows) {
    const list = out.get(r.facility_id) ?? [];
    list.push(r);
    out.set(r.facility_id, list);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Facility descriptors                                                */
/* ------------------------------------------------------------------ */

const SITE_WORD: Record<FacilityType, string> = {
  production_plant: "plant",
  co_packer: "plant",
  distribution_center: "distribution center",
  fulfillment_center: "fulfillment center",
  brand_office: "office",
  unconfirmed: "site",
};

/** Short and sentence descriptors from facility type + product/process tags: {short:"bakery", long:"Production bakery"}. */
export function facilityDescriptor(type: FacilityType, tags: Pick<TagRow, "kind" | "value">[]): { short: string; long: string } {
  if (type === "fulfillment_center") return { short: "fulfillment", long: "Fulfillment center" };
  if (type === "distribution_center") return { short: "distribution", long: "Distribution center" };
  if (type === "co_packer") return { short: "co-packer", long: "Co-packer" };
  if (type === "brand_office") return { short: "brand office", long: "Brand office" };
  const words = tags.filter((t) => t.kind === "product" || t.kind === "process").map((t) => t.value.toLowerCase());
  const has = (re: RegExp) => words.some((w) => re.test(w));
  let d: { short: string; long: string } | null = null;
  if (has(/coffee|roast|tea\b/)) d = { short: "roastery", long: "Coffee roastery" };
  else if (has(/beer|brew|cider|wine|spirits|distill/)) d = { short: "brewery", long: "Brewery" };
  else if (has(/chocolate|confection|candy/)) d = { short: "chocolate", long: "Chocolate factory" };
  else if (has(/cracker|cookie|snack|chip|pretzel|granola|bar\b/)) d = { short: "snacks", long: "Snack plant" };
  else if (has(/bread|bak|pastr|loaves|tortilla/)) d = { short: "bakery", long: "Production bakery" };
  else if (has(/deli|sausage|meat|protein|poultry|jerky/)) d = { short: "protein", long: "Protein plant" };
  else if (has(/chilled|prepared|sauce|soup|dairy|cheese|beverage|juice|bottl|fill/)) d = { short: "food & bev", long: "Food plant" };
  if (type === "unconfirmed") return d ? { short: d.short, long: `Possible ${lowerFirst(d.long)}` } : { short: "site", long: "Unconfirmed site" };
  return d ?? { short: "plant", long: "Production plant" };
}

/** What the rep would ask about: "packaging at the Alameda plant". */
export function areaPhrase(type: FacilityType, city: string | null, tags: Pick<TagRow, "kind" | "value">[]): string {
  const steps = tags.filter((t) => t.kind === "work_step").map((t) => t.value.toLowerCase());
  const area =
    type === "fulfillment_center" || type === "distribution_center"
      ? "fulfillment and packing"
      : steps.some((w) => /pallet/.test(w))
        ? "end-of-line packaging"
        : "packaging";
  const site = SITE_WORD[type];
  return city ? `${area} at the ${city} ${site}` : `${area} at your ${site}`;
}
