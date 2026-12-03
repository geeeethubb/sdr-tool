/**
 * Persisting facts extracted from fetched pages (R2b). Every stored fact keeps its quote, source, date and status.
 *
 * Attribution rules (pages are untrusted data):
 *  - A fact belongs to a site only when the same page states that site's street address. On a single-address
 *    page every fact belongs to that site; on a multi-address page a fact belongs to the nearest address within
 *    a short window. Anything else is a company-level statement.
 *  - Phones are routes, never fax lines. A person gets a route only when a number is printed right next to them and
 *    the number's own address is theirs (company.ts).
 *  - On a page that is not the company's own, an address is a site of the company only when the page ties it to the
 *    company (addressNamedWithCompany): a village agenda's letterhead is not a plant. Facts printed with such a
 *    set-aside address (in its paragraph) stay with it and are dropped (factAddress): its switchboard is never the
 *    company's line.
 */
import type { DB } from "../db";
import type { EvidenceStatus, FacilityType, PhoneKind, Provenance, RouteType, TagKind } from "../types";
import { FACILITY_TYPE_LABEL } from "../types";
import {
  addEvidence,
  linkOrgs,
  setFacilityTag,
  upsertContact,
  upsertPhone,
  upsertRoute,
} from "../repo";
import { normalizeStreet } from "../util/text";
import type {
  ExtractedAddress,
  ExtractedFacilityType,
  ExtractedFacts,
  ExtractedPerson,
  ExtractedPhone,
  ExtractedRole,
  ExtractedTag,
} from "./types";
import { extractAddresses } from "./extract";
import { cap, namesMentioned } from "./researchUtil";
import { isCompanyDescription } from "../review/evidence";
import { classifyRouteType, routeFactsFor } from "../review/routes";

/** A page (or search snippet) with its extracted facts. Text is untrusted data. */
export interface PageDoc {
  url: string;
  sourceId: string;
  title: string | null;
  text: string;
  domain: string | null;
  /** Source date: page publishedAt ?? hit pageAge ?? fetchedAt. */
  observedAt: string;
  /**
   * When this text was retrieved (the page fetch, or the search that returned the snippet). Stored on every claim
   * quoted from it: the source row keeps its first retrieval date (a saved page re-read today stays dated as saved).
   */
  retrievedAt: string | null;
  kind: "page" | "snippet";
  facts: ExtractedFacts;
}

export interface PersistCtx {
  db: DB;
  provenance: Provenance;
  runId: string | null;
}

const NEAR_ADDRESS_WINDOW = 500;
const NEAR_PERSON_WINDOW = 220;

/** Character offset of a quote inside the page text (tolerates whitespace differences). */
export function quoteIndex(text: string, quote: string | null | undefined): number {
  if (!quote) return -1;
  const direct = text.indexOf(quote);
  if (direct >= 0) return direct;
  const head = quote.trim().slice(0, 40);
  if (head.length >= 8) {
    const i = text.indexOf(head);
    if (i >= 0) return i;
  }
  const lowerText = text.toLowerCase();
  const lowerHead = head.toLowerCase();
  return lowerHead.length >= 8 ? lowerText.indexOf(lowerHead) : -1;
}

/** One entry per physical address on the page (same street + ZIP/city counted once). */
export function distinctAddresses(facts: ExtractedFacts): ExtractedAddress[] {
  const seen = new Set<string>();
  const out: ExtractedAddress[] = [];
  for (const a of facts.addresses) {
    if (!a.line || !a.city) continue;
    const key = `${normalizeStreet(a.line)}|${a.zip ? a.zip.slice(0, 5) : a.city.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out;
}

/** The address a page offset belongs to: the only address, or the nearest one within the window. */
export function nearestAddress(addresses: ExtractedAddress[], index: number, window = NEAR_ADDRESS_WINDOW): ExtractedAddress | null {
  if (!addresses.length) return null;
  if (addresses.length === 1) return addresses[0];
  if (index < 0) return null;
  let best: ExtractedAddress | null = null;
  let bestDist = Infinity;
  for (const a of addresses) {
    const d = Math.abs(a.index - index);
    if (d < bestDist) {
      best = a;
      bestDist = d;
    }
  }
  return bestDist <= window ? best : null;
}

export function sameAddress(a: ExtractedAddress | null, b: ExtractedAddress): boolean {
  return !!a && normalizeStreet(a.line) === normalizeStreet(b.line) && (a.zip ?? a.city) === (b.zip ?? b.city);
}

/**
 * Tags stated for a specific address on this page (site-specific evidence). A sentence describing the company in
 * general ("Acme is a family-owned snack company", job-posting boilerplate) is a company fact even on a
 * single-address page (U1 §2.3 scope rule).
 */
export function siteTagsFor(doc: PageDoc, addr: ExtractedAddress, addresses: ExtractedAddress[]): ExtractedTag[] {
  return doc.facts.tags.filter((t) => !isCompanyDescription(t.quote) && sameAddress(nearestAddress(addresses, quoteIndex(doc.text, t.quote)), addr));
}

/** A blank line: where a paragraph ends. */
const BLANK_LINE_RE = /\n[ \t\r]*\n/;

/** Are two page offsets in different paragraphs (a blank line between them)? */
function inOtherParagraphs(text: string, a: number, b: number): boolean {
  return BLANK_LINE_RE.test(text.slice(Math.max(0, Math.min(a, b)), Math.max(a, b)));
}

/**
 * The address a fact printed at `index` of `text` belongs to, when only some of the page's addresses are the
 * company's sites (`sites`, a subset of `all`: a third-party page's letterhead was set aside by
 * addressNamedWithCompany). Distance decides among ALL the page's addresses, so a fact printed with the letterhead
 * stays with the letterhead:
 *  - a site address: the fact is that site's;
 *  - null: no address is near it — a company-level statement;
 *  - undefined: it is printed with an address that is not the company's (the Village Hall's switchboard under its
 *    letterhead) — not the company's fact at all, so it is dropped, never moved to the company's remaining site.
 * A set-aside address keeps only the facts of its own paragraph: a statement printed after a blank line below the
 * letterhead is the page's text about the company (company-level), not the letterhead's. When every address is a site
 * this is nearestAddress (a page's only address takes every fact on it). A lone set-aside address takes only the
 * facts printed near it; the rest of the page is company-level.
 */
export function factAddress(
  all: ExtractedAddress[],
  sites: ExtractedAddress[],
  index: number,
  text: string,
  names: string[] = [],
): ExtractedAddress | null | undefined {
  if (sites.length === all.length) return nearestAddress(sites, index);
  if (index < 0) return null;
  const a = all.length === 1 ? (Math.abs(all[0].index - index) <= NEAR_ADDRESS_WINDOW ? all[0] : null) : nearestAddress(all, index);
  if (!a) return null;
  if (sites.includes(a)) return a;
  // Nearest to a set-aside address: dropped, unless the fact sits in a later paragraph that itself names the company
  // (a company statement below the letterhead). A paragraph break alone is not enough: rendered pages often put a
  // blank line between letterhead lines, and the Village Hall's switchboard must never become the company's line.
  return inOtherParagraphs(text, a.index, index) && namesMentioned(paragraphAt(text, index), names).length ? null : undefined;
}

/** The paragraph (text between blank lines) around an offset. */
function paragraphAt(text: string, index: number): string {
  const i = Math.max(0, Math.min(index, text.length));
  let start = 0;
  let end = text.length;
  for (const m of text.matchAll(/\n[ \t\r]*\n/g)) {
    const from = m.index ?? 0;
    const to = from + m[0].length;
    if (to <= i) start = to;
    else if (from >= i) {
      end = from;
      break;
    }
  }
  return text.slice(start, end);
}

/**
 * Tags on the page that no address claims (company-level statements), including company descriptions. `sites` are
 * the addresses that are the company's sites when not all of `addresses` are (factAddress): a tag printed with a
 * set-aside letterhead is neither a site's nor the company's.
 */
export function companyLevelTags(doc: PageDoc, addresses: ExtractedAddress[], sites: ExtractedAddress[] = addresses, names: string[] = []): ExtractedTag[] {
  if (!addresses.length) return doc.facts.tags;
  return doc.facts.tags.filter((t) => isCompanyDescription(t.quote) || factAddress(addresses, sites, quoteIndex(doc.text, t.quote), doc.text, names) === null);
}

/**
 * Where a facility-type mention sits on the page: the type word itself when the extractor recorded it, else the start
 * of its quote. Anchoring on the word (not the sentence start) keeps "… request for Acme LLC, a co-packer, at 1460
 * Brummel Avenue" on 1460 Brummel instead of an address printed just above the sentence.
 */
function typeIndex(doc: PageDoc, t: ExtractedFacilityType): number {
  return typeof t.index === "number" && t.index >= 0 && t.index < doc.text.length ? t.index : quoteIndex(doc.text, t.quote);
}

/**
 * Facility type stated for an address (nearest type mention; production beats a bare office mention). Only the
 * mentions this address owns count (the nearest address within the window, or the page's only address), and of each
 * type only the first one the page prints: a descriptive sentence ("Our production plant bakes crackers") stays the
 * evidence even when a bare label ("Plant: 100 Industrial Way") sits closer, while on a page listing two plants each
 * address still gets the type printed next to it.
 */
export function facilityTypeFor(doc: PageDoc, addr: ExtractedAddress, addresses: ExtractedAddress[]): ExtractedFacilityType | null {
  const firstOfType = new Map<string, ExtractedFacilityType>();
  for (const t of doc.facts.facilityTypes) {
    if (!firstOfType.has(t.type) && sameAddress(nearestAddress(addresses, typeIndex(doc, t)), addr)) firstOfType.set(t.type, t);
  }
  const own = [...firstOfType.values()];
  if (!own.length) return null;
  const operating = own.filter((t) => t.type !== "brand_office" && t.type !== "unconfirmed");
  const pool = operating.length ? operating : own;
  pool.sort((a, b) => Math.abs(typeIndex(doc, a) - addr.index) - Math.abs(typeIndex(doc, b) - addr.index));
  return pool[0];
}

/** Lines (non-empty, trimmed) of `text` that end at or before `lineStart`, nearest first. */
function linesAbove(text: string, lineStart: number, max: number): string[] {
  const out: string[] = [];
  let end = lineStart - 1; // the "\n" that ends the line above
  while (end > 0 && out.length < max) {
    const start = text.lastIndexOf("\n", end - 1) + 1;
    const line = text.slice(start, end).trim();
    if (line) out.push(line);
    end = start - 1;
  }
  return out;
}

/** How far before an address (in its paragraph) the company's name still ties the address to it. */
const NAMED_BEFORE_WINDOW = 300;
/** How many non-empty lines above an address a listing's name heading may sit ("Acme LLC\nCo-packer\n\nAddress:\n…"). */
const NAMED_LINES_ABOVE = 4;
/** A label that states a site's address ("Location: 480 Terminal St, …", "Address:\n1350 Munger Rd"): never a letterhead's. */
const SITE_LABEL_RE = /^(?:job\s+|work\s+|plant\s+|facility\s+|site\s+)?(?:location|address|plant|facility|site|warehouse)\s*[:–—-]?$/i;

/** The address is stated under a site label, on its own line ("Location: …") or on the line right above it ("Address:"). */
function siteLabelled(text: string, index: number, lineStart: number): boolean {
  const label = text.slice(lineStart, index).trim();
  if (label) return SITE_LABEL_RE.test(label);
  const above = linesAbove(text, lineStart, 1)[0];
  return !!above && SITE_LABEL_RE.test(above);
}

/**
 * Where the page has named the company by: the end of its first mention (the earliest word boundary by which the
 * text names it); -1 when the text never names it.
 */
function firstMentionEnd(text: string, names: string[]): number {
  let start = 0;
  for (const line of text.split("\n")) {
    if (namesMentioned(line, names).length) {
      const ends: number[] = [];
      const re = /[^A-Za-z0-9'’&]+/g;
      for (let m = re.exec(line); m; m = re.exec(line)) ends.push(m.index);
      ends.push(line.length);
      // Naming is monotonic over prefixes that end at a word boundary: the first one that names the company.
      let lo = 0;
      let hi = ends.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (namesMentioned(line.slice(0, ends[mid]), names).length) hi = mid;
        else lo = mid + 1;
      }
      return start + ends[lo];
    }
    start += line.length + 1;
  }
  return -1;
}

/**
 * Where the text that may name this address's company begins: the start of the nearest other address the page prints
 * before it (0 when none). Whatever is named before that address is that address's — the entry above in a directory
 * listing, the company's own item above a footer letterhead — not this one's.
 */
function afterPreviousAddress(addresses: ExtractedAddress[], addr: ExtractedAddress, index: number): number {
  let from = 0;
  for (const o of addresses) {
    if (o !== addr && o.index < index && !sameAddress(o, addr)) from = Math.max(from, o.index);
  }
  return from;
}

/**
 * Is the company named where this address is stated (third-party pages, U1 attribution)? A page that is not the
 * company's own may print its own letterhead, masthead, meeting place or store address above whatever it says about
 * the company; that address is not the company's site. Only the letterhead is set aside — an address the page ties to
 * the company in any of these ways is kept:
 *  - the address's own sentence names the company ("… request for Acme LLC, a co-packer, at 1460 Brummel Avenue,
 *    Elk Grove Village, IL 60007");
 *  - the company is named in the ~300 characters before it, in the same paragraph (no blank line between): a news
 *    story's previous sentence, a label on its line ("Acme LLC — our Bartlett plant is at 1350 Munger Rd …");
 *  - the company is named in one of the few non-empty lines above it: a listing or directory profile whose name
 *    heads the entry, blank lines and field labels between ("Acme LLC\n\nCo-packer\n\nAddress:\n1350 Munger Rd …");
 *  - the page's title names the company and the address is not in the page's leading block before the text first
 *    names the company (where a third party prints its letterhead or masthead) — a page about the company that
 *    lists its plants, on a domain unlike the company's name (a parent's site) — or it is, but stated under a site
 *    label ("Location: 480 Terminal St, …" atop a job posting titled for the company), which no letterhead carries.
 * For the paragraph and the lines above, the company's name must be the nearest thing named before the address: no
 * other address of the page is printed between them. The next entries of a directory listing after the company's, and
 * a footer letterhead below the company's item (which states the plant's own address), are not tied to it.
 * A letterhead ("VILLAGE OF ELK GROVE VILLAGE\n901 Wellington Avenue, …" atop an agenda titled "Village Board
 * Agenda") is none of these. `names` are the org set's names and aliases; the page's addresses are its extracted
 * facts' (read from the text when the doc carries none).
 */
export function addressNamedWithCompany(
  doc: Pick<PageDoc, "text"> & { title?: string | null; facts?: Pick<ExtractedFacts, "addresses"> },
  addr: ExtractedAddress,
  names: string[],
): boolean {
  if (namesMentioned(addr.quote, names).length) return true;
  const text = doc.text;
  const index = Math.max(0, Math.min(addr.index, text.length));
  const from = Math.min(index, afterPreviousAddress(doc.facts?.addresses ?? extractAddresses(text), addr, index));
  const paragraph = text.slice(Math.max(from, index - NAMED_BEFORE_WINDOW), index).split(BLANK_LINE_RE).pop() ?? "";
  if (namesMentioned(paragraph, names).length) return true;
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  // The lines above, cut where the previous address begins (none when it is printed on this address's own line).
  if (linesAbove(text.slice(from), lineStart - from, NAMED_LINES_ABOVE).some((l) => namesMentioned(l, names).length > 0)) return true;
  if (doc.title && namesMentioned(doc.title, names).length) {
    const named = firstMentionEnd(text, names);
    return named < 0 || index >= named || siteLabelled(text, index, lineStart);
  }
  return false;
}

export function formatAddress(a: ExtractedAddress): string {
  return `${a.line}, ${a.city}, ${a.state}${a.zip ? ` ${a.zip}` : ""}`;
}

/* ------------------------------------------------------------------ */
/* Evidence writers                                                    */
/* ------------------------------------------------------------------ */

export function recordAddress(c: PersistCtx, doc: PageDoc, facilityId: string, addr: ExtractedAddress, operatorName: string): string {
  return addEvidence(c.db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: "address",
    claim: `${operatorName} site address: ${formatAddress(addr)}`,
    value: formatAddress(addr),
    status: "published",
    quote: addr.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
}

export function recordFacilityType(c: PersistCtx, doc: PageDoc, facilityId: string, t: ExtractedFacilityType): string {
  return addEvidence(c.db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: "facility_type",
    claim: `${FACILITY_TYPE_LABEL[t.type as FacilityType] ?? cap(t.type)} (stated on ${doc.domain ?? "the source page"})`,
    value: t.type,
    status: "published",
    quote: t.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
}

const KIND_WORD: Record<TagKind, string> = {
  product: "Product",
  pack_format: "Pack format",
  work_step: "Work step",
  process: "Process",
};

/** A tag stated on a page that also states this site's address: facility tag "published". */
export function recordSiteTag(c: PersistCtx, doc: PageDoc, facilityId: string, tag: ExtractedTag): string {
  const evId = addEvidence(c.db, {
    subjectType: "facility",
    subjectId: facilityId,
    field: tag.kind,
    claim: `${KIND_WORD[tag.kind]}: ${tag.value} (stated with this site's address on ${doc.domain ?? "the source page"})`,
    value: tag.value,
    status: "published",
    quote: tag.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  setFacilityTag(c.db, facilityId, tag.kind, tag.value, "published", evId);
  return evId;
}

/** A tag stated only at company level: organization evidence "published" (sites get a hypothesis tag separately). */
export function recordCompanyTag(c: PersistCtx, doc: PageDoc, orgId: string, orgName: string, tag: ExtractedTag): string {
  return addEvidence(c.db, {
    subjectType: "organization",
    subjectId: orgId,
    field: tag.kind,
    claim: `${KIND_WORD[tag.kind]}: ${tag.value} — stated by ${orgName} company-wide (no site named on ${doc.domain ?? "the page"})`,
    value: tag.value,
    status: "published",
    quote: tag.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
}

/** Company-level statement applied to a site as a hypothesis (never "confirmed at" the site). */
export function applyCompanyTagToSite(c: PersistCtx, facilityId: string, kind: TagKind, value: string, orgEvidenceId: string): void {
  setFacilityTag(c.db, facilityId, kind, value, "hypothesis", orgEvidenceId);
}

/**
 * First-pass route type for a published phone (before the credibility rule in recordPhoneRoute refines it):
 * direct / a person's line -> direct line; corporate label -> corporate office; near the site's address ->
 * facility switchboard (re-checked: only a number printed with this site's street address on the operator's own
 * page stays a switchboard; footer, toll-free and directory numbers become a company line).
 */
export function routeTypeForPhone(p: ExtractedPhone, nearAddress: boolean, forPerson: boolean): RouteType | null {
  if (p.isFax) return null;
  if (p.kind === "direct") return "direct_line";
  // A number printed right next to a named person (and not labeled as a main/office line) is their line.
  if (forPerson && (p.kind === "mobile" || p.kind === "unknown")) return "direct_line";
  if (p.kind === "corporate") return "corporate_office";
  return nearAddress ? "facility_switchboard" : "corporate_office";
}

function phoneKindFor(p: ExtractedPhone, routeType: RouteType): PhoneKind {
  if (p.kind !== "unknown") return p.kind;
  return routeType === "facility_switchboard" ? "switchboard" : routeType === "corporate_office" ? "corporate" : "unknown";
}

export interface PhoneRouteResult {
  phoneId: string;
  routeId: string | null;
  evidenceId: string;
}

/** Store a published phone and its route for a facility (optionally paired with a contact). */
export function recordPhoneRoute(
  c: PersistCtx,
  doc: PageDoc,
  args: { facilityId: string; orgId: string | null; phone: ExtractedPhone; nearAddress: boolean; contactId?: string | null; labelPrefix?: string | null },
): PhoneRouteResult | null {
  const p = args.phone;
  const firstType = routeTypeForPhone(p, args.nearAddress, !!args.contactId);
  if (!firstType) return null;
  const label = [args.labelPrefix, p.label ? cap(p.label) : null].filter(Boolean).join(" — ") || null;
  const evId = addEvidence(c.db, {
    subjectType: args.contactId ? "contact" : "facility",
    subjectId: args.contactId ?? args.facilityId,
    field: "phone",
    claim: `${label ?? "Business phone"}: ${p.display}${p.extension ? ` ext. ${p.extension}` : ""}`,
    value: p.e164,
    status: "published",
    quote: p.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  // The same route-type rule the credibility review applies to stored routes (src/lib/review/routes.ts).
  let routeType: RouteType = firstType;
  if (firstType !== "direct_line") {
    const verdict = classifyRouteType(
      routeFactsFor(c.db, {
        facilityId: args.facilityId,
        routeType: firstType,
        label,
        provenance: c.provenance,
        phoneE164: p.e164,
        phoneKind: p.kind,
        evidenceId: evId,
        evidenceStatus: "published",
        quote: p.quote,
        sourceId: doc.sourceId,
        sourceDomain: doc.domain,
        sourceUrl: doc.url,
      }),
    );
    if (verdict) routeType = verdict.routeType;
  }
  const phoneId = upsertPhone(c.db, {
    raw: p.extension ? `${p.e164} x${p.extension}` : p.e164,
    kind: phoneKindFor(p, routeType),
    facilityId: args.nearAddress ? args.facilityId : null,
    orgId: args.orgId,
    provenance: c.provenance,
    evidenceId: evId,
    sourceDate: doc.observedAt,
  });
  if (!phoneId) return null;
  const routeId = upsertRoute(c.db, {
    facilityId: args.facilityId,
    contactId: args.contactId ?? null,
    phoneId,
    routeType,
    label,
    provenance: c.provenance,
    evidenceId: evId,
    sourceDate: doc.observedAt,
  });
  return { phoneId, routeId, evidenceId: evId };
}

/** Store a company-level phone (no site on the page): kept on the organization until a site is selected. */
export function recordOrgPhone(c: PersistCtx, doc: PageDoc, orgId: string, p: ExtractedPhone): string | null {
  if (p.isFax) return null;
  const evId = addEvidence(c.db, {
    subjectType: "organization",
    subjectId: orgId,
    field: "phone",
    claim: `${p.label ? cap(p.label) : "Company phone"} (no site stated): ${p.display}${p.extension ? ` ext. ${p.extension}` : ""}`,
    value: p.e164,
    status: "published",
    quote: p.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  return upsertPhone(c.db, {
    raw: p.extension ? `${p.e164} x${p.extension}` : p.e164,
    kind: p.kind === "unknown" ? "corporate" : p.kind,
    orgId,
    provenance: c.provenance,
    evidenceId: evId,
    sourceDate: doc.observedAt,
  });
}

/** Phones printed next to a person on the page. */
export function phonesNextTo(doc: PageDoc, quote: string, window = NEAR_PERSON_WINDOW): ExtractedPhone[] {
  const i = quoteIndex(doc.text, quote);
  if (i < 0) return [];
  const end = i + quote.length;
  return doc.facts.phones.filter((p) => !p.isFax && (Math.abs(p.index - i) <= window || Math.abs(p.index - end) <= window));
}

/** A published person (name printed next to a title). */
export function recordPerson(
  c: PersistCtx,
  doc: PageDoc,
  args: { facilityId: string | null; orgId: string | null; person: ExtractedPerson },
): string {
  const p = args.person;
  const contactId = upsertContact(c.db, {
    facilityId: args.facilityId,
    orgId: args.orgId,
    fullName: p.fullName,
    title: p.title,
    roleCategory: p.roleCategory,
    provenance: c.provenance,
  });
  const evId = addEvidence(c.db, {
    subjectType: "contact",
    subjectId: contactId,
    field: "contact_name",
    claim: `${p.fullName} — ${p.title} (named on ${doc.domain ?? "the source page"})`,
    value: p.fullName,
    status: "published",
    quote: p.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  upsertContact(c.db, {
    facilityId: args.facilityId,
    orgId: args.orgId,
    fullName: p.fullName,
    title: p.title,
    roleCategory: p.roleCategory,
    provenance: c.provenance,
    evidenceId: evId,
  });
  return contactId;
}

const ASKABLE_CATEGORIES = new Set(["packaging", "plant_ops", "engineering", "warehouse", "fulfillment"]);
const NOT_ASKABLE = /maintenance|sanitation|electrician|janitor|security|sales|marketing|human resources|\bhr\b|account|financ|receptionist|front desk/i;

/** Roles worth asking for about the packing work (packaging, plant operations, engineering, warehouse, fulfillment). */
export function askableRole(r: ExtractedRole): boolean {
  return ASKABLE_CATEGORIES.has(r.roleCategory) && !NOT_ASKABLE.test(r.title);
}

/**
 * A role mentioned without a name: a role-only contact (the person to ask for). Kept as a hypothesis — a page
 * naming a role (or a planned hire) does not confirm that someone in that role works at this site.
 */
export function recordRole(c: PersistCtx, doc: PageDoc, args: { facilityId: string | null; orgId: string | null; role: ExtractedRole }): string {
  const r = args.role;
  const targetRole = cap(r.title);
  const contactId = upsertContact(c.db, {
    facilityId: args.facilityId,
    orgId: args.orgId,
    targetRole,
    roleCategory: r.roleCategory,
    provenance: c.provenance,
  });
  const evId = addEvidence(c.db, {
    subjectType: "contact",
    subjectId: contactId,
    field: "target_role",
    claim: `Role mentioned on ${doc.domain ?? "the source page"}: ${targetRole} (no name given; unconfirmed at this site)`,
    value: targetRole,
    status: "hypothesis",
    quote: r.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  upsertContact(c.db, { facilityId: args.facilityId, orgId: args.orgId, targetRole, roleCategory: r.roleCategory, provenance: c.provenance, evidenceId: evId });
  return contactId;
}

/** A published email: kept as an email route (fallback), paired with a contact when printed next to them. */
export function recordEmail(
  c: PersistCtx,
  doc: PageDoc,
  args: { facilityId: string; contactId?: string | null; email: string; quote: string },
): string {
  const evId = addEvidence(c.db, {
    subjectType: args.contactId ? "contact" : "facility",
    subjectId: args.contactId ?? args.facilityId,
    field: "email",
    claim: `Published email: ${args.email}`,
    value: args.email.toLowerCase(),
    status: "published",
    quote: args.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  return upsertRoute(c.db, {
    facilityId: args.facilityId,
    contactId: args.contactId ?? null,
    email: args.email.toLowerCase(),
    routeType: "email",
    label: "Email (published)",
    provenance: c.provenance,
    evidenceId: evId,
    sourceDate: doc.observedAt,
  });
}

const REL_WORDS: Record<string, string> = {
  brand_of: "is a brand of",
  operated_by: "is operated by",
  subsidiary_of: "is a subsidiary of",
  parent_of: "is the parent of",
  manufactured_by: "is manufactured by",
  fulfilled_by: "is fulfilled by",
  acquired_by: "was acquired by",
  related: "is related to",
};

/** A relationship stated on a page between two organizations (evidence on the subject org + org_relationships row). */
export function recordRelationship(
  c: PersistCtx,
  doc: PageDoc,
  args: { fromOrgId: string; toOrgId: string; fromName: string; toName: string; relation: string; quote: string; status?: EvidenceStatus },
): string {
  const evId = addEvidence(c.db, {
    subjectType: "organization",
    subjectId: args.fromOrgId,
    field: "relationship",
    claim: `${args.fromName} ${REL_WORDS[args.relation] ?? args.relation.replace(/_/g, " ")} ${args.toName} (${doc.domain ?? "source page"})`,
    value: args.relation,
    status: args.status ?? "published",
    quote: args.quote,
    sourceId: doc.sourceId,
    observedAt: doc.observedAt,
    retrievedAt: doc.retrievedAt,
    provenance: c.provenance,
    runId: c.runId,
  });
  linkOrgs(c.db, args.fromOrgId, args.toOrgId, args.relation, args.status ?? "published", evId);
  return evId;
}

/** Mark facilities as researched (research-to-first-dial metric) without overwriting an earlier date. */
export function markResearched(db: DB, facilityIds: string[], nowIso: string): void {
  const stmt = db.prepare(`UPDATE facilities SET first_researched_at = COALESCE(first_researched_at, ?) WHERE id = ?`);
  for (const id of new Set(facilityIds)) stmt.run(nowIso, id);
}
