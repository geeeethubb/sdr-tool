/**
 * Field helpers for saved-search result rows and cited lines (pure, unit-tested). Every factual line the rep sees
 * carries its source (domain + retrieval date) beside it; quotes are untrusted source text and only ever become
 * plain text (a tooltip), never HTML. Counts follow the run status: "0 matches" only after a successful search.
 */
import type { AskFor, CitedClaim, EvidenceView, SavedSearchSummary, SearchResultView, SourceView } from "@/lib/api-types";
import type { EvidenceStatus, MatchKind, Provenance } from "@/lib/types";
import { plural } from "@/lib/client/format";
import { ASK_FOR, ROUTE_BASIS_LABEL, ROUTE_TYPE_LABEL, fmtDateWithYear } from "@/lib/client/vocabulary";
import { askForPhrase, routingInstruction } from "@/lib/callprep";
import { placeOf, shortDate } from "./labels";
import { eligibilityText } from "./batchRows";

export interface ClaimView {
  text: string;
  status: EvidenceStatus;
  quote: string | null;
  source: SourceView | null;
  /**
   * When this claim's own quote was retrieved (live research). A source row keeps its first retrieval date, so a
   * page re-read today must not show the saved corpus's date; null (saved/imported) → the source's date.
   */
  retrievedAt: string | null;
  /** Backed by a source and not a hypothesis. */
  verified: boolean;
}

/** A cited claim as the server sends it; it may also carry its evidence row's own retrieval date. */
type CitedClaimIn = CitedClaim & { retrievedAt?: string | null };

const urlKey = (url: string) => url.trim().toLowerCase();

/**
 * The claim's own retrieval date: carried on the claim, else from the result's evidence row that states it (same
 * source URL and exact quote; the newest when several runs read the same text). Null → the source's date.
 */
function claimRetrievedAt(c: CitedClaimIn, evidence: readonly EvidenceView[] | undefined): string | null {
  if (c.retrievedAt) return c.retrievedAt;
  const quote = c.quote?.trim();
  if (!c.source || !quote || !evidence?.length) return null;
  const url = urlKey(c.source.url);
  let best: string | null = null;
  for (const e of evidence) {
    if (!e.retrievedAt || !e.source || urlKey(e.source.url) !== url || e.quote?.trim() !== quote) continue;
    if (!best || e.retrievedAt > best) best = e.retrievedAt;
  }
  return best;
}

function claim(c: CitedClaimIn | null | undefined, evidence?: readonly EvidenceView[]): ClaimView | null {
  const text = c?.text?.trim();
  if (!c || !text) return null;
  return {
    text,
    status: c.status,
    quote: c.quote?.trim() || null,
    source: c.source ?? null,
    retrievedAt: claimRetrievedAt(c, evidence),
    verified: !!c.source && c.status !== "hypothesis",
  };
}

/**
 * The facility's street address with the source that states it. Without address evidence the card's city/state (or
 * street) is shown with the amber "Unverified" after it (ClaimLine), never as a sourced fact.
 */
export function addressField(r: Pick<SearchResultView, "addressClaim" | "facility"> & Partial<Pick<SearchResultView, "evidence">>): ClaimView | null {
  const sourced = claim(r.addressClaim, r.evidence);
  if (sourced) return sourced;
  const f = r.facility;
  const text = [f.addressLine, placeOf(f.city, f.state)].filter(Boolean).join(", ");
  return text ? { text, status: "hypothesis", quote: null, source: null, retrievedAt: null, verified: false } : null;
}

/** What happens at the site, from the facility's own evidence. */
export function whatHappensField(r: Pick<SearchResultView, "whatHappens"> & Partial<Pick<SearchResultView, "evidence">>): ClaimView | null {
  return claim(r.whatHappens, r.evidence);
}

export function askForText(r: Pick<SearchResultView, "askFor">): string | null {
  return r.askFor?.trim() || null;
}

export function openingQuestionText(r: Pick<SearchResultView, "openingQuestion">): string | null {
  return r.openingQuestion?.replace(/\s+/g, " ").trim() || null;
}

/** "oaklandfoods.com" from the stored domain or the URL (www. dropped). */
export function sourceDomain(source: Pick<SourceView, "domain" | "url" | "title">): string {
  if (source.domain) return source.domain.replace(/^www\./, "");
  try {
    return new URL(source.url).hostname.replace(/^www\./, "");
  } catch {
    return source.title ?? source.url;
  }
}

/**
 * Retrieval date shown beside a claim: the claim's own evidence date when it has one (live research), else the
 * source's (the original date for saved research).
 */
export function claimDate(source: Pick<SourceView, "retrievedAt" | "publishedAt">, retrievedAt?: string | null): string | null {
  return retrievedAt || source.retrievedAt || source.publishedAt || null;
}

/**
 * The one date beside a claim's source link, with its kind and year (evidence-chip words): the retrieval date
 * ("Retrieved Nov 18, 2026" — the claim's own, else the source's), else the page's own date ("Dated Mar 2, 2026").
 * A retrieval date is never shown bare, so it cannot read as the date of the fact. Null when neither is known.
 */
export function shortClaimDate(source: Pick<SourceView, "retrievedAt" | "publishedAt">, retrievedAt?: string | null): string | null {
  const retrieved = fmtDateWithYear(retrievedAt || source.retrievedAt || null);
  if (retrieved) return `Retrieved ${retrieved}`;
  const dated = fmtDateWithYear(source.publishedAt);
  return dated ? `Dated ${dated}` : null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * Plain-text tooltip: the exact quote, page title, then the dates with their kind in the evidence-chip words
 * ("Dated Sep 20, 2022" / "Page date unknown", then "Retrieved Nov 18, 2026"; the claim's own retrieval first).
 */
export function sourceTooltip(
  source: Pick<SourceView, "title" | "url" | "publishedAt" | "retrievedAt">,
  quote: string | null,
  retrievedAt?: string | null,
): string {
  const lines: string[] = [];
  if (quote) lines.push(`“${clip(quote.replace(/\s+/g, " ").trim(), 300)}”`);
  lines.push(source.title?.trim() || source.url);
  const published = fmtDateWithYear(source.publishedAt);
  lines.push(published ? `Dated ${published}` : "Page date unknown");
  const retrieved = fmtDateWithYear(retrievedAt || source.retrievedAt);
  if (retrieved) lines.push(`Retrieved ${retrieved}`);
  return lines.join("\n");
}

export interface CitedSource {
  source: SourceView;
  quote: string | null;
  /** The evidence row's own retrieval date (null → the source's date). */
  retrievedAt: string | null;
}

/** Sources behind a cited brief line, one per URL (evidence ids that don't resolve or have no link are skipped). */
export function citedSources(evidenceIds: string[], byId: Map<string, EvidenceView>, max = 2): CitedSource[] {
  const out: CitedSource[] = [];
  const seen = new Set<string>();
  for (const id of evidenceIds) {
    const e = byId.get(id);
    if (!e?.source) continue;
    const key = urlKey(e.source.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ source: e.source, quote: e.quote, retrievedAt: e.retrievedAt ?? null });
    if (out.length >= max) break;
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The evidence that states the brief's address (field "address"), preferring the one whose value matches it. */
export function addressEvidence(address: string | null, evidence: EvidenceView[]): EvidenceView | null {
  const withSource = evidence.filter((e) => e.field === "address" && e.source);
  if (!withSource.length) return null;
  if (address) {
    const a = norm(address.split(",")[0] ?? address);
    const hit = withSource.find((e) => a && (norm(e.value ?? "").includes(a) || norm(e.claim).includes(a) || norm(e.quote ?? "").includes(a)));
    if (hit) return hit;
  }
  return withSource.length === 1 ? withSource[0] : null;
}

type SearchStatus = SavedSearchSummary["status"];

/**
 * Result count for a saved search. "N matches" / "0 matches" only after a successful search and qualification
 * pass; saved records found while live search is pending read "N saved matches"; partial results kept from an
 * interrupted search read "N matches so far". Pending or failed searches with nothing found show no count (their
 * Setup needed / Retry state says what happened).
 */
export function resultCountText(status: SearchStatus | string, count: number, provenance?: Provenance | null): string | null {
  const n = Math.max(0, count || 0);
  switch (status) {
    case "succeeded":
      return provenance === "saved" ? plural(n, "saved match", "saved matches") : plural(n, "match", "matches");
    case "partial":
    case "pending":
      return n > 0 ? plural(n, "saved match", "saved matches") : null;
    case "failed":
      return n > 0 ? `${plural(n, "match", "matches")} so far` : null;
    default:
      return n > 0 ? plural(n, "match", "matches") : null;
  }
}

/** Text in place of the result list when it is empty. */
export function emptyResultsText(status: SearchStatus | string): string {
  return status === "succeeded" ? "0 matches" : "No results yet";
}

/* ------------------------------------------------------------------ */
/* Credibility-aware counts and the collapsed match row                */
/* ------------------------------------------------------------------ */

export interface MatchCounts {
  eligible: number;
  review: number;
  removed: number;
}

type CountRow = Pick<SearchResultView, "facility" | "reviewStatus">;

/**
 * Counts for the matches header. The server's distinct-facility counts win; until a search carries them, rows
 * that already have review fields are counted with the same rule (distinct facilities; eligible = facility and
 * result eligible, inside the territory, not do-not-contact). Null when eligibility was never computed: the
 * header then keeps the plain result count.
 */
export function matchCounts(
  summary: Partial<Pick<SavedSearchSummary, "eligibleCount" | "reviewCount" | "removedCount">>,
  results: CountRow[],
): MatchCounts | null {
  const reviewed = results.some((r) => r.reviewStatus || r.facility.reviewStatus);
  if (summary.eligibleCount == null && summary.reviewCount == null && !reviewed) return null;
  const eligible = new Set<string>();
  const review = new Set<string>();
  const removed = new Set<string>();
  for (const r of results) {
    // Keyed by the canonical facility, like the server: a same-site pair is one facility in whichever bucket.
    const key = r.facility.linkedTo?.facilityId ?? r.facility.id;
    if (r.reviewStatus === "unsupported") removed.add(key);
    else if (r.reviewStatus === "needs_review" || r.facility.reviewStatus === "needs_review") review.add(key);
    else if (!r.facility.dnc && r.facility.territoryStatus === "inside") eligible.add(key);
  }
  // One bucket per facility, in the server's order: eligible > review > removed.
  for (const k of eligible) review.delete(k);
  for (const k of [...eligible, ...review]) removed.delete(k);
  return {
    eligible: summary.eligibleCount ?? eligible.size,
    review: summary.reviewCount ?? review.size,
    removed: summary.removedCount ?? removed.size,
  };
}

/**
 * Header count line: "3 eligible · 2 need review" once eligibility exists; before that the plain result-count
 * rules (resultCountText). "0 matches" only when eligible and review are both 0 after a successful search.
 */
export function matchCountsText(status: SearchStatus | string, total: number, provenance: Provenance | null | undefined, counts: MatchCounts | null): string | null {
  if (!counts) return resultCountText(status, total, provenance);
  if (counts.eligible + counts.review === 0) return status === "succeeded" ? "0 matches" : null;
  return eligibilityText(counts.eligible, counts.review);
}

export interface FirstScreenMessage {
  title: string;
  detail: string | null;
  /**
   * In-page target for the one next action: the review group, the do-not-contact / outside-territory group, the
   * removed list, the rep-rejected list, or Research's similar-plant search.
   */
  jump: "review" | "blocked" | "removed" | "rejected" | "find" | null;
}

/** Rows shown per group (distinct facilities, the same sets as the lists and the counts). */
export interface ShownGroups {
  eligible: number;
  review: number;
  /** Removed by validation (an automatic evidence failure). */
  removed: number;
  /** Rejected by a rep. */
  rejected?: number;
  /** Passed the review but do not contact or not inside the territory. */
  blocked?: number;
}

/**
 * The first-screen message when no eligible row is shown (null when there is one): "No eligible matches yet — 3
 * need review", "0 matches" (succeeded, nothing eligible or in review, with what the listed rows are), or "No
 * results yet" (pending / failed).
 */
export function firstScreenMessage(status: SearchStatus | string, shown: ShownGroups): FirstScreenMessage | null {
  if (shown.eligible > 0) return null;
  const blocked = Math.max(0, shown.blocked ?? 0);
  const rejected = Math.max(0, shown.rejected ?? 0);
  const blockedText =
    blocked > 0 ? `${plural(blocked, "match is", "matches are")} do not contact or not confirmed inside the territory, so not counted or added to a campaign.` : null;
  if (shown.review > 0) {
    return { title: `No eligible matches yet — ${shown.review} ${shown.review === 1 ? "needs" : "need"} review`, detail: blockedText, jump: "review" };
  }
  const removedText =
    shown.removed > 0
      ? `${plural(shown.removed, "result was", "results were")} removed by validation: the evidence did not show the requested work at a named site.`
      : null;
  const rejectedText = rejected > 0 ? `${plural(rejected, "result was", "results were")} rejected by a rep.` : null;
  const detail = [blockedText, removedText, rejectedText].filter(Boolean).join(" ") || null;
  const jump: FirstScreenMessage["jump"] = blocked > 0 ? "blocked" : shown.removed > 0 ? "removed" : rejected > 0 ? "rejected" : null;
  if (status === "succeeded") return { title: "0 matches", detail, jump: jump ?? "find" };
  if (jump) return { title: "No eligible matches yet", detail, jump };
  return { title: emptyResultsText(status), detail: null, jump: null };
}

/**
 * Kinds that document the same work at the site: a company peer (same product family, documented work there) or a
 * workflow comparison (the same work step). A product comparison (a comparable product, no shared work step) is weaker.
 */
const VERIFIED_PEER_KINDS: readonly MatchKind[] = ["company_peer", "workflow_comparison"];

/**
 * Spec §2 Matches: "a useful state when … no verified peers match". When every eligible facility is a product comparison
 * (or a customer or possible introduction), say so at the top of the list instead of letting the rows read as peers.
 * Null when any eligible facility is a verified peer, or when nothing is eligible (firstScreenMessage covers that).
 */
export function noVerifiedPeersNote(kinds: readonly MatchKind[]): { title: string; detail: string } | null {
  if (!kinds.length || kinds.some((k) => VERIFIED_PEER_KINDS.includes(k))) return null;
  const products = kinds.filter((k) => k === "product_comparison").length;
  const others = kinds.length - products;
  const parts: string[] = [];
  if (products) {
    parts.push(
      `${plural(products, "match is a product comparison", "matches are product comparisons")}: a comparable product, but no shared work step is documented at ${products === 1 ? "the site" : "those sites"}. Confirm the work on the call before treating ${products === 1 ? "it" : "one"} as a peer.`,
    );
  }
  if (others) parts.push(`${plural(others, "match is", "matches are")} an existing customer or a possible introduction, not a peer.`);
  const title = products ? `No verified peers — ${plural(products, "product comparison", "product comparisons")}` : "No verified peers";
  return { title, detail: parts.join(" ") };
}

/** A parenthetical that names a source ("(alameda.legistar.com, Sep 20, 2022)") — the row shows sources itself. */
const SOURCE_PAREN = /\s*\((?=[^()]*(?:\b[a-z0-9-]+\.[a-z]{2,}\b|\b(?:19|20)\d{2}\b))[^()]*\)/gi;

/**
 * A word whose period does not end a sentence: a single capital or initial ("707 W. Tower Ave", "J. Smith", "U.S."),
 * a street, company or title abbreviation, or a lowercase one ("e.g.", "approx.").
 */
const ABBREVIATION = /(?:^|[\s(.~])(?:[A-Z]|St|Ave|Av|Blvd|Rd|Dr|Ln|Ct|Pl|Pkwy|Hwy|Ste|Bldg|Fl|No|Nos|Mt|Ft|Inc|Co|Corp|Ltd|Bros|Mr|Mrs|Ms|Jr|Sr|Dept|Est|Approx|e\.g|i\.e|etc|approx|vs|sq|ft|lb|lbs|oz|no)\.$/;

/**
 * The first sentence of a text: split at ". ", "! " or "? " before a capital or an opening quote, but never after an
 * abbreviation ("707 W. Tower Ave", "Suite No. 4", "Acme Co. Ltd"), so an address is never cut in half.
 */
export function firstSentenceOf(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  const re = /[.!?]\s+(?=[A-Z“"])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const head = t.slice(0, m.index + 1);
    if (t[m.index] === "." && ABBREVIATION.test(head)) continue;
    return head.trim();
  }
  return t;
}

/** A bare web address inside a citation ("alameda.legistar.com", "www.example.org/page"). */
const BARE_DOMAIN = /^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:\/\S*)?$/i;

/**
 * Drop only the source domain from a citation parenthetical and keep its date qualifier: "(alameda.legistar.com,
 * documented in 2022)" → "(documented in 2022)"; "(example.com)" goes; "(2022)" and "(consumer goods)" stay. The
 * year and its kind are part of the claim (spec §2: preserve historical qualifiers); the domain is shown as a link.
 */
export function withoutSourceDomains(text: string): string {
  return text
    .replace(/\s*\(([^()]*)\)/g, (whole, inner: string) => {
      const parts = inner.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
      const kept = parts.filter((p) => !BARE_DOMAIN.test(p));
      if (kept.length === parts.length) return whole;
      return kept.length ? ` (${kept.join(", ")})` : "";
    })
    .replace(/\s+([.,;!?])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * One specific clause for the collapsed row: the server's short reason, else the first sentence of the match
 * reason without its source parenthetical (the source sits in Details; the row's scope chip carries a historical
 * year), clipped to a scannable length.
 */
export function shortReasonText(r: Pick<SearchResultView, "shortReason" | "matchReason">, max = 160): string | null {
  const own = r.shortReason?.replace(/\s+/g, " ").trim();
  if (own) return own;
  const reason = r.matchReason?.replace(/\s+/g, " ").replace(SOURCE_PAREN, "").trim();
  if (!reason) return null;
  return clip(firstSentenceOf(reason), max);
}

export interface RouteCell {
  kind: "dnc" | "route" | "needs_number";
  /** "Company line", "Facility switchboard" … (vocabulary). Null when only the legacy route text is known. */
  typeLabel: string | null;
  phone: string | null;
  /**
   * Origin of the route with its dates in the evidence-chip words: "Published · Dated Feb 27, 2024 · Retrieved Nov 18,
   * 2026", "Published · Page date unknown · Retrieved Nov 18, 2026", "Rep-confirmed · Confirmed by rep Nov 20, 2026".
   * Older payloads without `bestRoute.dates`: "Published · Source date Nov 18, 2026" (the kind is unknown, so it is not
   * called a page date). Every date carries its year.
   */
  basis: string | null;
  /** Legacy route text or the next research action ("Find a phone route — example.com contact page"). */
  note: string | null;
}

/** The match row's best route; `dates` is sent by the server (discovery.bestRouteOf) beside the API fields. */
export type BestRoute = NonNullable<SearchResultView["bestRoute"]> & { dates?: string | null };

function basisText(basis: string | null | undefined): string | null {
  const b = basis?.trim();
  if (!b) return null;
  if (b in ROUTE_BASIS_LABEL) return ROUTE_BASIS_LABEL[b as keyof typeof ROUTE_BASIS_LABEL];
  return b.charAt(0).toUpperCase() + b.slice(1);
}

/** Route and next step for the collapsed row: route type + number + basis, or what to do without one. */
export function routeCell(r: Pick<SearchResultView, "facility" | "nextAction"> & { bestRoute?: BestRoute | null }, _now?: Date): RouteCell {
  const f = r.facility;
  if (f.dnc) return { kind: "dnc", typeLabel: null, phone: null, basis: null, note: null };
  const best = r.bestRoute;
  if (best) {
    const legacyDate = shortDate(best.sourceDate);
    const dates = best.dates?.trim() || (legacyDate ? `Source date ${legacyDate}` : null);
    const basis = [basisText(best.basis), dates].filter(Boolean).join(" · ") || null;
    const phone = best.phoneDisplay ?? null;
    return { kind: phone || f.bestPhone ? "route" : "needs_number", typeLabel: ROUTE_TYPE_LABEL[best.routeType] ?? null, phone: phone ?? f.bestPhone?.display ?? null, basis, note: null };
  }
  if (f.bestPhone) return { kind: "route", typeLabel: null, phone: f.bestPhone.display, basis: null, note: r.nextAction?.trim() || null };
  return { kind: "needs_number", typeLabel: null, phone: null, basis: null, note: r.nextAction?.trim() || null };
}

/* ------------------------------------------------------------------ */
/* Pilot pass: the fit sentence and the routing line on a match row    */
/* ------------------------------------------------------------------ */

/**
 * The row's one fit sentence (decision 6, R14): the server's fit line ("Baking and mixing documented here in 2022.",
 * built once by callprep.fitLine and shared with the facility page and Calls), else the older composition
 * ("<shared workflow> — <short reason>") for a payload without it. `fromServer` says which.
 */
export function fitText(r: Pick<SearchResultView, "fit" | "sharedWorkflow" | "shortReason" | "matchReason">): { text: string | null; workflow: string | null; fromServer: boolean } {
  const own = r.fit?.text?.replace(/\s+/g, " ").trim();
  if (own) return { text: own, workflow: null, fromServer: true };
  return { text: shortReasonText(r), workflow: r.sharedWorkflow?.trim() || null, fromServer: false };
}

/** Who to ask for, as the routing line words it: a named contact "<Name>, <Title>", else "the <role>". */
export function askForOf(r: Pick<SearchResultView, "askFor"> & { askForKind?: SearchResultView["askForKind"] }): AskFor | null {
  const raw = r.askFor?.replace(/\s+/g, " ").trim();
  if (!raw) return null;
  // The server writes a named contact as "<Name> — <Title>"; a role is a plain phrase ("Production / packing manager").
  const contact = r.askForKind === "contact" || (r.askForKind == null && raw.includes(" — "));
  if (contact) {
    const [name, ...title] = raw.split(" — ");
    return askForPhrase({ contactName: name, contactTitle: title.join(" — ") || null });
  }
  return askForPhrase({ role: raw });
}

/**
 * The routing line beside the number (R15): "Company line · Ask for the production or packing manager". The server's
 * row form (SearchResultView.routeLine, the shared callprep wording) wins; otherwise the same function builds it from
 * the best route and the ask-for. Without a route type it reads "Ask for <who>". Null when nothing is known.
 */
export function routeLineText(r: Pick<SearchResultView, "askFor" | "routeLine" | "askForKind"> & { bestRoute?: BestRoute | null }): string | null {
  const own = r.routeLine?.replace(/\s+/g, " ").trim();
  if (own) return own;
  const ask = askForOf(r);
  if (r.bestRoute?.routeType) return routingInstruction({ routeType: r.bestRoute.routeType, askFor: ask }, "row");
  return ask ? `${ASK_FOR} ${ask.text}` : null;
}

/** Split a routing line into its route part and its ask-for part ("Ask for …" or a direct line's contact). */
export function splitRouteLine(line: string): { route: string | null; ask: string | null } {
  const i = line.indexOf(`${ASK_FOR} `);
  if (i >= 0) {
    const route = line.slice(0, i).replace(/\s*·\s*$/, "").trim();
    return { route: route || null, ask: line.slice(i).trim() };
  }
  const dot = line.indexOf(" · ");
  if (dot >= 0 && /^Direct line\b/.test(line)) return { route: line.slice(0, dot), ask: line.slice(dot + 3) };
  return { route: line, ask: null };
}
